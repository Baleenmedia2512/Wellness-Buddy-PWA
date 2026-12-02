/**
 * Validate OTP
 * POST /api/upline/validate-otp
 *
 * Validates OTP code, checks 24-hour expiry, updates user's UplineCoachId
 * Completes the setup process
 */

import {
  getMysqlClient,
} from "../../../utils/mysqlClient.js";
import { nowUtc } from '../../../shared/lib/datetime/index.js';
import bcrypt from "bcryptjs";
import logger from '../../../shared/lib/logger.js';
import {
  completeUplineCoachApproval,
} from '../../../features/upline/uplineApproval.service.js';
import { recordLegacyApprovalDecision } from '../../../features/approvals/approval.service.js';
import { APPROVAL_TYPE_UPLINE_COACH } from '../../../features/approvals/workflows/uplineCoach.workflow.js';
import { isValidEmailOtp } from '../../../features/auth/domain/otp-length.rules.js';

const MAX_OTP_ATTEMPTS = 5;

export default async function handler(req, res) {
  // Handle CORS
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, authorization",
    );
    res.status(200).end();
    return;
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, authorization");

  // Only allow POST requests
  if (req.method !== "POST") {
    res.status(405).json({
      success: false,
      error: "Method not allowed",
    });
    return;
  }

  try {
    // Resolve requester by email (legacy) or userId (phone / pre-email onboarding).
    const { otp, email, userId } = req.body;
    const uid = userId != null && String(userId).trim() !== ''
      ? Number(userId)
      : null;

    if (!email && !(uid && Number.isFinite(uid))) {
      res.status(400).json({
        success: false,
        error: "Email or userId is required",
      });
      return;
    }

    // Get OTP from request body
    if (!otp || !isValidEmailOtp(otp)) {
      res.status(400).json({
        success: false,
        error: "OTP must be exactly 4 digits",
      });
      return;
    }

    // Connect to MySQL
    const db = getMysqlClient();

    // ── Demo account: fixed OTP 0000 accepted, but do real DB ops ──────────
    // No OTP is emailed to the demo account, so we accept the fixed code and
    // then continue through the normal flow (DB records already exist after login).
    const DEMO_ACCOUNTS = ['testereasywork@gmail.com'];
    const DEMO_OTP = '0000';
    const isDemoAccount = !!(email && DEMO_ACCOUNTS.includes(String(email).toLowerCase().trim()));
    // ─────────────────────────────────────────────────────────────────────────

    // Get requester's UserId
    let requesterId = null;
    if (uid && Number.isFinite(uid)) {
      const { data: byId, error: byIdErr } = await db
        .from("team_table")
        .select("UserId")
        .eq("UserId", uid)
        .maybeSingle();
      if (byIdErr) throw byIdErr;
      requesterId = byId?.UserId ?? null;
    } else {
      const { data: userRows, error: userError } = await db
        .from("team_table")
        .select("UserId")
        .eq("Email", email)
        .limit(1);

      if (userError) throw userError;
      requesterId = userRows?.[0]?.UserId ?? null;
    }

    if (!requesterId) {
      res.status(404).json({
        success: false,
        error: "User not found",
      });
      return;
    }

    // Get pending request
    const { data: requestRows, error: requestError } = await db
      .from("approval_requests_table")
      .select(
        "Id, RequesterId, UplineCoachId, OtpHash, OtpExpiresAt, OtpAttempts, Status",
      )
      .eq("RequesterId", requesterId)
      .eq("Status", "pending")
      .order("RequestedAt", { ascending: false })
      .limit(1);

    if (requestError) throw requestError;

    if (!requestRows || requestRows.length === 0) {
      res.status(404).json({
        success: false,
        error: "No pending request found",
      });
      return;
    }

    const request = requestRows[0];

    // Check if OTP has expired (24 hours)
    const now = new Date();
    const expiresAt = new Date(request.OtpExpiresAt);

    if (now > expiresAt) {
      // Mark as expired
      await db
        .from("approval_requests_table")
        .update({ Status: "expired" })
        .eq("Id", request.Id);

      res.status(400).json({
        success: false,
        error: "This code has expired (24 hours). Please send a new request.",
        expired: true,
      });
      return;
    }

    // Check max attempts
    if (request.OtpAttempts >= MAX_OTP_ATTEMPTS) {
      // Delete request after max attempts
      await db
        .from("approval_requests_table")
        .delete()
        .eq("Id", request.Id);

      res.status(400).json({
        success: false,
        error: "Maximum attempts exceeded. Please send a new request.",
        maxAttemptsExceeded: true,
      });
      return;
    }

    // Verify OTP
    logger.debug("Verifying OTP:", {
      inputOtp: otp,
      storedHash: request.OtpHash?.substring(0, 20) + "...",
      requesterId: requesterId,
      requestId: request.Id,
    });

    const isValid = (isDemoAccount && otp === '0000') || await bcrypt.compare(otp, request.OtpHash);

    logger.debug("OTP validation result:", isValid);

    if (!isValid) {
      // Increment attempts
      const newAttempts = request.OtpAttempts + 1;

      await db
        .from("approval_requests_table")
        .update({ OtpAttempts: newAttempts })
        .eq("Id", request.Id);

      res.status(400).json({
        success: false,
        error: "Incorrect verification code",
        attemptsLeft: MAX_OTP_ATTEMPTS - newAttempts,
      });
      return;
    }

    // OTP is valid! Complete setup

    // Get requester's TeamId (optional lead claim)
    const { data: requesterData, error: requesterDataError } = await db
      .from("team_table")
      .select("TeamId")
      .eq("UserId", requesterId);

    if (requesterDataError) throw requesterDataError;

    // Apply coach connection, seat assignment, reactivation & BCM purge via shared service
    const completed = await completeUplineCoachApproval({
      requestId: request.Id,
      requesterId,
      uplineCoachId: request.UplineCoachId,
    });

    try {
      await recordLegacyApprovalDecision({
        approvalType: APPROVAL_TYPE_UPLINE_COACH,
        entityId: String(request.Id),
        requesterUserId: requesterId,
        status: 'approved',
        action: 'legacy_otp_verified',
        reason: 'Verified via OTP compatibility endpoint',
      });
    } catch {
      /* non-fatal — centralized audit sync */
    }

    res.status(200).json({
      success: true,
      message: "Setup complete! You are now part of your coach's team.",
      coach: completed.coach,
      teamSeat: completed.teamSeat || null,
      coachTeamId: completed.coachTeamId || null,
      redirectTo: "/dashboard",
    });
    return;
  } catch (error) {
    console.error("Error validating OTP:", error);

    res.status(500).json({
      success: false,
      error: "Failed to validate OTP",
      details:
        process.env.NODE_ENV === "development" ? error.message : undefined,
    });
    return;
  }
}
