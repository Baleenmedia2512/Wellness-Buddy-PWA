/**
 * TestimonialVideoStatusCard.jsx
 * Shows the member's result-video status and OTP verification flow.
 */
import React from 'react';
import { AlertCircle, CheckCircle, Clock, Mail, Pencil } from 'lucide-react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import VideoThumbnailCard from './VideoThumbnailCard.jsx';

const STATUS_CONFIG = {
  pending: {
    label: 'Pending Sponsor Approval',
    badgeClass: 'bg-amber-100 text-amber-800',
    Icon: Clock,
  },
  verified: {
    label: 'Verified',
    badgeClass: 'bg-green-100 text-green-800',
    Icon: CheckCircle,
  },
  rejected: {
    label: 'Rejected by Coach',
    badgeClass: 'bg-red-100 text-red-800',
    Icon: AlertCircle,
  },
  none: {
    label: 'Not Uploaded',
    badgeClass: 'bg-red-100 text-red-800',
    Icon: AlertCircle,
  },
};

export default function TestimonialVideoStatusCard({ video, onEdit }) {
  if (!video || video.videoStatus === 'none') return null;

  const cfg = STATUS_CONFIG[video.videoStatus] || STATUS_CONFIG.none;
  const StatusIcon = cfg.Icon;

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-gray-800">Your Result Videos</h2>
        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${cfg.badgeClass}`}>
          <StatusIcon className="h-3.5 w-3.5" /> {cfg.label}
        </span>
      </div>

      {(video.healthVideoUrl || video.businessVideoUrl) && (
        <div className="flex gap-2">
          {video.healthVideoUrl && (
            <div className="flex-1">
              <VideoThumbnailCard
                url={video.healthVideoUrl}
                label="Health Results"
                accentColor="bg-green-600"
              />
            </div>
          )}
          {video.businessVideoUrl && (
            <div className="flex-1">
              <VideoThumbnailCard
                url={video.businessVideoUrl}
                label="Business Results"
                accentColor="bg-blue-600"
              />
            </div>
          )}
        </div>
      )}
      {(!video.healthVideoUrl && !video.businessVideoUrl) && (
        <p className="text-xs text-gray-400 italic">Video links not yet available</p>
      )}

      {video.videoStatus === 'verified' && video.videoVerifiedAt && (
        <p className="text-xs text-green-600 font-medium">
          ✅ Verified on {new Date(video.videoVerifiedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
        </p>
      )}

      {video.videoStatus === 'pending' && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-1">
          <p className="text-sm text-amber-800 font-medium flex items-center gap-2">
            <Mail className="h-4 w-4 shrink-0" />
            Waiting for coach approval
          </p>
          <p className="text-xs text-amber-700">
            Your sponsor received an email with Approve and Reject buttons.
          </p>
        </div>
      )}

      {video.videoStatus === 'rejected' && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 space-y-1">
          <p className="text-sm text-red-800 font-semibold">
            Rejected — not accepted by coach
          </p>
          <p className="text-xs text-red-700">
            Please upload new video(s) and submit again for approval.
          </p>
        </div>
      )}

      {onEdit && (
        <>
          <TouchFeedbackButton
            onClick={onEdit}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-gray-300 text-gray-700 text-sm font-semibold hover:border-green-400 hover:text-green-700 transition-colors"
          >
            <Pencil className="h-4 w-4" />
            Change Videos
          </TouchFeedbackButton>
          <p className="text-xs text-gray-400 text-center">
            Replacing a video sends a fresh Approve / Reject email to your sponsor.
          </p>
        </>
      )}
    </div>
  );
}
