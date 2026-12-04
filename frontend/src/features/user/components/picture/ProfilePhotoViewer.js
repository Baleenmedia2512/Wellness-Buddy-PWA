// Full-screen profile photo. Swipe right to left to play the selfie-with-coach video.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Camera, Crop } from 'lucide-react';

const ProfilePhotoViewer = ({
  isOpen,
  src,
  videoUrl = null,
  initialPage = 0,
  alt = 'Profile photo',
  onClose,
  onRecrop,
  onChange,
}) => {
  const [page, setPage] = useState(0);
  const dragRef = useRef({ x: 0, y: 0, active: false });
  const videoRef = useRef(null);
  const hasVideo = Boolean(videoUrl);
  const pageCount = src && hasVideo ? 2 : 1;

  useEffect(() => {
    if (!isOpen) return undefined;
    const start = hasVideo && !src ? 1 : (initialPage === 1 && hasVideo ? 1 : 0);
    setPage(start);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'ArrowLeft' && hasVideo && src) setPage(1);
      if (e.key === 'ArrowRight' && hasVideo && src) setPage(0);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose, initialPage, hasVideo, src]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return undefined;
    if (page === 1 && hasVideo) {
      const play = el.play();
      if (play && typeof play.catch === 'function') play.catch(() => {});
    } else {
      el.pause();
    }
    return undefined;
  }, [page, hasVideo, videoUrl, isOpen]);

  if (!isOpen || (!src && !hasVideo)) return null;

  const onPointerDown = (event) => {
    if (pageCount < 2) return;
    dragRef.current = { x: event.clientX, y: event.clientY, active: true };
  };

  const onPointerUp = (event) => {
    if (!dragRef.current.active) return;
    const dx = event.clientX - dragRef.current.x;
    const dy = event.clientY - dragRef.current.y;
    dragRef.current.active = false;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
    event.stopPropagation();
    setPage(dx < 0 ? 1 : 0);
  };

  const title = page === 1 ? 'Selfie with coach' : 'Profile photo';

  return createPortal(
    <div
      className="fixed inset-0 flex flex-col bg-black"
      style={{ zIndex: 370 }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <header
        className="flex-shrink-0 flex items-center gap-2 px-2"
        style={{
          paddingTop: 'max(12px, env(safe-area-inset-top))',
          paddingBottom: '12px',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-full text-white hover:bg-white/15"
          aria-label="Back"
        >
          <ArrowLeft className="w-6 h-6" />
        </button>
        <span className="flex-1 text-white font-semibold text-base">{title}</span>
      </header>

      <div
        className="relative flex-1 min-h-0 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        <div
          className="flex h-full transition-transform duration-300"
          style={{
            width: pageCount === 2 ? '200%' : '100%',
            transform: page === 1 && pageCount === 2 ? 'translateX(-50%)' : 'translateX(0)',
          }}
        >
          {src ? (
            <div className="w-1/2 h-full flex items-center justify-center" style={{ width: pageCount === 2 ? '50%' : '100%' }}>
              <img
                src={src}
                alt={alt}
                className="w-full max-h-full object-contain rounded-xl"
                draggable={false}
              />
            </div>
          ) : null}
          {hasVideo ? (
            <div className="h-full flex items-center justify-center" style={{ width: pageCount === 2 ? '50%' : '100%' }}>
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                playsInline
                className="w-full max-h-full object-contain rounded-xl bg-black"
              />
            </div>
          ) : null}
        </div>
      </div>

      <footer
        className="flex-shrink-0 px-4 pt-3"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {pageCount === 2 ? (
          <p className="text-center text-xs text-white/80 mb-3">
            {page === 0 ? 'Swipe left for the selfie video' : 'Swipe right for the profile photo'}
          </p>
        ) : null}
        {pageCount === 2 ? (
          <div className="flex justify-center gap-2 mb-3" aria-hidden="true">
            <span className={`h-1.5 w-1.5 rounded-full ${page === 0 ? 'bg-white' : 'bg-white/40'}`} />
            <span className={`h-1.5 w-1.5 rounded-full ${page === 1 ? 'bg-white' : 'bg-white/40'}`} />
          </div>
        ) : null}
        {page === 0 ? (
          <div className="flex gap-3">
            {onRecrop && (
              <button
                type="button"
                onClick={onRecrop}
                className="flex-1 py-3 px-4 rounded-xl bg-white/10 text-white font-semibold inline-flex items-center justify-center gap-2"
              >
                <Crop className="w-4 h-4" />
                Re-crop
              </button>
            )}
            {onChange && (
              <button
                type="button"
                onClick={onChange}
                className="flex-1 py-3 px-4 rounded-xl bg-green-500 text-white font-semibold inline-flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4" />
                Change
              </button>
            )}
          </div>
        ) : null}
      </footer>
    </div>,
    document.body,
  );
};

export default ProfilePhotoViewer;
