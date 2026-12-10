/**
 * QR Attendance Service
 * Handles public QR check-in submission (no auth/OTP required) and resolves
 * sponsor club/city plus existing app user lookup.
 */
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { getWorkingPhysicalCentre } from '../nutrition-centers/workingPhysicalCentre.service.js';
import { findCenterById } from '../nutrition-centers/centers.repository.js';
import { getUserTimezoneIana } from '../user/domain/userTimezone.js';
import { IANA_IST, todayInTimezone } from '../../shared/lib/datetime/index.js';
import * as qrRepo from './qr-attendance.repository.js';
import {
  resolveClubCityFromCenter,
  resolveQrAttendanceTimestamp,
  validateQrAttendanceInput,
} from './domain/qr-attendance.rules.js';
import { invalidateActivityReportCachesForViewer } from './activity-report.service.js';

export async function submitQrAttendance(body) {
  const input = validateQrAttendanceInput(body);
  const sponsor = await qrRepo.fetchSponsorById(input.sponsorUserId);
  if (!sponsor) {
    throw new ValidationError(404, 'Selected sponsor was not found or is inactive');
  }

  const [centre, matchedUser, sponsorTz] = await Promise.all([
    getWorkingPhysicalCentre(sponsor.UserId, sponsor.WorkingPhysicalCentreId).catch(() => null),
    qrRepo.findActiveUserByPhone(input.normalizedPhone).catch(() => null),
    getUserTimezoneIana(sponsor.UserId).catch(() => IANA_IST),
  ]);

  const effectiveTz = sponsorTz || IANA_IST;
  const todayYmd = todayInTimezone(effectiveTz);
  const alreadyMarked = await qrRepo.hasQrAttendanceForPhoneOnDate({
    normalizedPhone: input.normalizedPhone,
    dateYmd: todayYmd,
    timezoneIana: effectiveTz,
  });
  if (alreadyMarked) {
    throw new ValidationError(409, 'Your attendance is already marked for today.');
  }

  let coachCity = null;
  if (centre?.id) {
    const centerRes = await findCenterById(centre.id).catch(() => null);
    coachCity = resolveClubCityFromCenter(centerRes?.data);
  }

  let city = coachCity;
  let village = null;
  if (matchedUser?.UserId) {
    const known = await qrRepo.findLatestKnownCityForUser(matchedUser.UserId).catch(() => null);
    if (known?.city) city = known.city;
    if (known?.village) village = known.village;
  }

  const inserted = await qrRepo.insertQrAttendance({
    name: input.name,
    phone: input.phone,
    normalizedPhone: input.normalizedPhone,
    sponsorUserId: sponsor.UserId,
    matchedUserId: matchedUser?.UserId ?? null,
    clubName: centre?.name || null,
    city,
    village,
  });

  invalidateActivityReportCachesForViewer(sponsor.UserId);

  const ts = resolveQrAttendanceTimestamp(inserted.createdAtUtc, sponsorTz || IANA_IST);

  return {
    httpStatus: 201,
    body: {
      success: true,
      message: 'Attendance recorded successfully',
      data: {
        id: inserted.id,
        name: matchedUser?.UserName || input.name,
        phone: input.phone,
        sponsorUserId: sponsor.UserId,
        sponsorName: sponsor.UserName || 'Coach',
        clubName: centre?.name || 'Remote',
        city: city || null,
        isExistingUser: Boolean(matchedUser?.UserId),
        date: ts?.date || null,
        time: ts?.time || null,
      },
    },
  };
}
