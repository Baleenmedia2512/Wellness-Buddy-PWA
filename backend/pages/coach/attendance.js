import { useEffect, useRef, useState } from 'react';
import Head from 'next/head';

function formatDisplayTime(hhmmss) {
  if (!hhmmss || typeof hhmmss !== 'string') return '—';
  const [hRaw, mRaw] = hhmmss.split(':');
  const h = Number.parseInt(hRaw, 10);
  const m = Number.parseInt(mRaw, 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmmss;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

const COUNTRY_CODES = [
  { code: 'IN', dial: '+91', label: '🇮🇳 +91' },
  { code: 'US', dial: '+1', label: '🇺🇸 +1' },
  { code: 'GB', dial: '+44', label: '🇬🇧 +44' },
  { code: 'AE', dial: '+971', label: '🇦🇪 +971' },
  { code: 'SA', dial: '+966', label: '🇸🇦 +966' },
  { code: 'SG', dial: '+65', label: '🇸🇬 +65' },
  { code: 'MY', dial: '+60', label: '🇲🇾 +60' },
  { code: 'AU', dial: '+61', label: '🇦🇺 +61' },
  { code: 'NZ', dial: '+64', label: '🇳🇿 +64' },
  { code: 'QA', dial: '+974', label: '🇶🇦 +974' },
  { code: 'KW', dial: '+965', label: '🇰🇼 +965' },
  { code: 'OM', dial: '+968', label: '🇴🇲 +968' },
  { code: 'BH', dial: '+973', label: '🇧🇭 +973' },
  { code: 'LK', dial: '+94', label: '🇱🇰 +94' },
  { code: 'NP', dial: '+977', label: '🇳🇵 +977' },
  { code: 'BD', dial: '+880', label: '🇧🇩 +880' },
  { code: 'PK', dial: '+92', label: '🇵🇰 +92' },
  { code: 'DE', dial: '+49', label: '🇩🇪 +49' },
  { code: 'FR', dial: '+33', label: '🇫🇷 +33' },
  { code: 'IT', dial: '+39', label: '🇮🇹 +39' },
  { code: 'ES', dial: '+34', label: '🇪🇸 +34' },
  { code: 'NL', dial: '+31', label: '🇳🇱 +31' },
  { code: 'CH', dial: '+41', label: '🇨🇭 +41' },
  { code: 'JP', dial: '+81', label: '🇯🇵 +81' },
  { code: 'KR', dial: '+82', label: '🇰🇷 +82' },
  { code: 'CN', dial: '+86', label: '🇨🇳 +86' },
  { code: 'HK', dial: '+852', label: '🇭🇰 +852' },
  { code: 'ID', dial: '+62', label: '🇮🇩 +62' },
  { code: 'TH', dial: '+66', label: '🇹🇭 +66' },
  { code: 'PH', dial: '+63', label: '🇵🇭 +63' },
  { code: 'VN', dial: '+84', label: '🇻🇳 +84' },
  { code: 'ZA', dial: '+27', label: '🇿🇦 +27' },
  { code: 'NG', dial: '+234', label: '🇳🇬 +234' },
  { code: 'KE', dial: '+254', label: '🇰🇪 +254' },
  { code: 'BR', dial: '+55', label: '🇧🇷 +55' },
  { code: 'MX', dial: '+52', label: '🇲🇽 +52' },
];

function normalizePhoneInput(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 15);
}

function normalizeDialInput(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 4);
  return digits ? `+${digits}` : '+';
}

export default function ClubAttendancePage() {
  const [name, setName] = useState('');
  const [countrySelect, setCountrySelect] = useState('+91');
  const [customDial, setCustomDial] = useState('+');
  const [phone, setPhone] = useState('');
  const [sponsorQuery, setSponsorQuery] = useState('');
  const [sponsorOptions, setSponsorOptions] = useState([]);
  const [sponsorSearching, setSponsorSearching] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedSponsor, setSelectedSponsor] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedRecord, setSubmittedRecord] = useState(null);

  const searchAbortRef = useRef(null);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, []);

  useEffect(() => {
    if (selectedSponsor) {
      setSponsorOptions([]);
      setShowSuggestions(false);
      return;
    }

    const q = sponsorQuery.trim();
    if (q.length < 2) {
      setSponsorOptions([]);
      setSponsorSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      if (searchAbortRef.current) searchAbortRef.current.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSponsorSearching(true);
      try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        const payload = await res.json();
        if (res.ok && payload?.success && Array.isArray(payload.coaches)) {
          setSponsorOptions(payload.coaches);
          setShowSuggestions(true);
        } else {
          setSponsorOptions([]);
        }
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setSponsorOptions([]);
        }
      } finally {
        setSponsorSearching(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      if (searchAbortRef.current) searchAbortRef.current.abort();
    };
  }, [sponsorQuery, selectedSponsor]);

  const handleSelectSponsor = (coach) => {
    setSelectedSponsor({
      userId: coach.userId,
      displayName: coach.displayName || coach.userName,
      userName: coach.userName,
      email: coach.email || '',
    });
    setSponsorQuery(coach.displayName || coach.userName || '');
    setShowSuggestions(false);
    setError('');
  };

  const handleClearSponsor = () => {
    setSelectedSponsor(null);
    setSponsorQuery('');
    setSponsorOptions([]);
    setShowSuggestions(false);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    const cleanName = name.trim();
    const effectiveDial = countrySelect === 'OTHER' ? customDial.trim() : countrySelect;
    const digits = phone.replace(/\D/g, '');
    const fullDigitsCount = effectiveDial.replace(/\D/g, '').length + digits.length;
    if (cleanName.length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (!/^\+\d{1,4}$/.test(effectiveDial)) {
      setError('Please enter a valid country code (for example +91).');
      return;
    }
    if (digits.length < 5 || fullDigitsCount < 6 || fullDigitsCount > 15) {
      setError('Please enter a valid mobile number.');
      return;
    }
    if (!selectedSponsor?.userId) {
      setError('Please search and select your sponsor.');
      return;
    }

    const fullPhone = `${effectiveDial}${digits}`;
    setSubmitting(true);
    try {
      const res = await fetch('/api/activity/qr-attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          phone: fullPhone,
          sponsorUserId: selectedSponsor.userId,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.success) {
        setError(payload?.message || payload?.error || 'Could not record attendance. Please try again.');
        return;
      }
      setSubmittedRecord(payload.data);
    } catch {
      setError('Network error while submitting. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setSubmittedRecord(null);
    setName('');
    setPhone('');
    setSelectedSponsor(null);
    setSponsorQuery('');
    setSponsorOptions([]);
    setError('');
  };

  return (
    <>
      <Head>
        <title>Club Attendance Check-In — Wellness Valley</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
      </Head>

      <main className="page">
        <div className="card">
          <div className="brandBar">
            <img
              src="/wellness-valley-mark.png"
              alt="Wellness Valley"
              className="brandLogo"
            />
            <div>
              <h1 className="brandTitle">Wellness Valley</h1>
              <p className="brandSub">Club Attendance Check-In</p>
            </div>
          </div>

          {submittedRecord ? (
            <div className="successWrap">
              <div className="successIcon" aria-hidden="true">✓</div>
              <h2 className="successTitle">Attendance Recorded</h2>
              <p className="successDesc">
                Your attendance has been marked under{' '}
                <strong>{submittedRecord.sponsorName}</strong>.
              </p>

              <dl className="summaryList">
                <div className="summaryRow">
                  <dt>Name</dt>
                  <dd>{submittedRecord.name}</dd>
                </div>
                <div className="summaryRow">
                  <dt>Mobile</dt>
                  <dd>{submittedRecord.phone}</dd>
                </div>
                <div className="summaryRow">
                  <dt>Sponsor</dt>
                  <dd>{submittedRecord.sponsorName}</dd>
                </div>
                <div className="summaryRow">
                  <dt>Club</dt>
                  <dd>{submittedRecord.clubName || 'Remote'}</dd>
                </div>
                {submittedRecord.city ? (
                  <div className="summaryRow">
                    <dt>City</dt>
                    <dd>{submittedRecord.city}</dd>
                  </div>
                ) : null}
                <div className="summaryRow">
                  <dt>Entry Date</dt>
                  <dd>{submittedRecord.date || '—'}</dd>
                </div>
                <div className="summaryRow">
                  <dt>Entry Time</dt>
                  <dd>{formatDisplayTime(submittedRecord.time)}</dd>
                </div>
              </dl>

              <button type="button" className="secondaryBtn" onClick={handleReset}>
                Mark Another Attendance
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="form">
              <div className="field">
                <label htmlFor="att-name" className="label">
                  Name <span className="req">*</span>
                </label>
                <input
                  id="att-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your full name"
                  autoComplete="name"
                  maxLength={120}
                  className="input"
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="att-phone" className="label">
                  Mobile Number <span className="req">*</span>
                </label>
                <div className="phoneGroup">
                  <div className="countrySelectWrap">
                    <select
                      aria-label="Country code"
                      value={countrySelect}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCountrySelect(val);
                        if (val === 'OTHER' && !/^\+\d+$/.test(customDial)) {
                          setCustomDial('+');
                        }
                      }}
                      className="countrySelect"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={`${c.code}-${c.dial}`} value={c.dial}>
                          {c.label}
                        </option>
                      ))}
                      <option value="OTHER">🌐 +</option>
                    </select>
                    <svg
                      className="countryChevron"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2.2}
                        d="M19 9l-7 7-7-7"
                      />
                    </svg>
                  </div>
                  {countrySelect === 'OTHER' && (
                    <input
                      type="tel"
                      inputMode="tel"
                      aria-label="Custom country code"
                      value={customDial}
                      onChange={(e) => setCustomDial(normalizeDialInput(e.target.value))}
                      placeholder="+Code"
                      maxLength={5}
                      className="customDialInput"
                    />
                  )}
                  <input
                    id="att-phone"
                    type="tel"
                    inputMode="numeric"
                    value={phone}
                    onChange={(e) => setPhone(normalizePhoneInput(e.target.value))}
                    placeholder="Enter mobile number"
                    autoComplete="tel-national"
                    maxLength={15}
                    className="phoneInput"
                    required
                  />
                </div>
              </div>

              <div className="field" ref={dropdownRef}>
                <label htmlFor="att-sponsor" className="label">
                  Select Sponsor <span className="req">*</span>
                </label>
                <p className="fieldHint">
                  Search by name, email, phone number, or Herbalife ID
                </p>
                {selectedSponsor ? (
                  <div className="selectedSponsorCard">
                    <div className="sponsorAvatar sponsorAvatarActive">
                      {(selectedSponsor.displayName || selectedSponsor.userName || '?')
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                    <div className="sponsorInfo">
                      <div className="selectedName">{selectedSponsor.displayName}</div>
                      {selectedSponsor.email ? (
                        <div className="selectedMeta">{selectedSponsor.email}</div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={handleClearSponsor}
                      className="clearBtn"
                      aria-label="Change sponsor"
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="autocompleteWrap">
                    <div className="searchInputWrap">
                      <svg
                        className="searchIcon"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                        />
                      </svg>
                      <input
                        id="att-sponsor"
                        type="text"
                        value={sponsorQuery}
                        onChange={(e) => {
                          setSponsorQuery(e.target.value);
                          if (e.target.value.trim().length >= 2) {
                            setShowSuggestions(true);
                          }
                        }}
                        onFocus={() => {
                          if (sponsorOptions.length > 0) setShowSuggestions(true);
                        }}
                        placeholder="Name, email, phone, or Herbalife ID"
                        autoComplete="off"
                        className="input searchInput"
                      />
                    </div>
                    {sponsorSearching && (
                      <div className="searchStatus">Searching sponsors…</div>
                    )}
                    {!sponsorSearching && showSuggestions && sponsorQuery.trim().length >= 2 && (
                      <div className="suggestionsList" role="listbox">
                        {sponsorOptions.length === 0 ? (
                          <div className="emptySuggest">
                            No sponsors found matching &ldquo;{sponsorQuery.trim()}&rdquo;
                          </div>
                        ) : (
                          sponsorOptions.map((coach) => {
                            const label = coach.displayName || coach.userName || 'Coach';
                            return (
                              <button
                                key={coach.userId}
                                type="button"
                                role="option"
                                onClick={() => handleSelectSponsor(coach)}
                                className="suggestionCard"
                              >
                                <div className="sponsorAvatar">
                                  {label.charAt(0).toUpperCase()}
                                </div>
                                <div className="sponsorInfo">
                                  <span className="suggName">{label}</span>
                                  {coach.email ? (
                                    <span className="suggSub">{coach.email}</span>
                                  ) : null}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {error ? (
                <div className="errorBox" role="alert">
                  {error}
                </div>
              ) : null}

              <button type="submit" disabled={submitting} className="submitBtn">
                {submitting ? 'Submitting…' : 'Submit Attendance'}
              </button>
            </form>
          )}
        </div>
      </main>

      <style jsx global>{`
        * {
          box-sizing: border-box;
        }
        html,
        body {
          margin: 0;
          padding: 0;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          background: linear-gradient(160deg, #ecfdf5 0%, #f8fafc 55%, #f0fdf4 100%);
          color: #111827;
          min-height: 100vh;
        }
        .page {
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px 16px;
        }
        .card {
          width: 100%;
          max-width: 440px;
          background: #ffffff;
          border: 1px solid #d1fae5;
          border-radius: 20px;
          box-shadow: 0 18px 40px -24px rgba(22, 101, 52, 0.35);
          padding: 24px 20px;
        }
        .brandBar {
          display: flex;
          align-items: center;
          gap: 12px;
          padding-bottom: 18px;
          margin-bottom: 20px;
          border-bottom: 1px solid #f1f5f9;
        }
        .brandLogo {
          width: 56px;
          height: 56px;
          object-fit: contain;
          border-radius: 10px;
          flex-shrink: 0;
        }
        .brandTitle {
          margin: 0;
          font-size: 18px;
          font-weight: 800;
          color: #14532d;
          line-height: 1.2;
        }
        .brandSub {
          margin: 2px 0 0;
          font-size: 13px;
          font-weight: 600;
          color: #16a34a;
        }
        .form {
          display: flex;
          flex-direction: column;
          gap: 16px;
        }
        .field {
          display: flex;
          flex-direction: column;
          gap: 6px;
          position: relative;
        }
        .label {
          font-size: 13px;
          font-weight: 700;
          color: #374151;
        }
        .req {
          color: #dc2626;
        }
        .input {
          width: 100%;
          padding: 12px 14px;
          border-radius: 12px;
          border: 1.5px solid #e2e8f0;
          font-size: 15px;
          color: #111827;
          background: #ffffff;
          outline: none;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .input:focus {
          border-color: #16a34a;
          box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.14);
        }
        .phoneGroup {
          display: flex;
          align-items: stretch;
          width: 100%;
          border-radius: 12px;
          border: 1.5px solid #e2e8f0;
          background: #ffffff;
          overflow: hidden;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .phoneGroup:focus-within {
          border-color: #16a34a;
          box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.14);
        }
        .countrySelectWrap {
          position: relative;
          display: flex;
          align-items: center;
          flex-shrink: 0;
          border-right: 1px solid #e2e8f0;
          background: #f8fafc;
        }
        .countrySelect {
          appearance: none;
          -webkit-appearance: none;
          width: 82px;
          border: none;
          background: transparent;
          padding: 12px 20px 12px 10px;
          font-size: 14px;
          font-weight: 600;
          color: #111827;
          outline: none;
          cursor: pointer;
        }
        .countryChevron {
          position: absolute;
          right: 6px;
          width: 13px;
          height: 13px;
          color: #6b7280;
          pointer-events: none;
        }
        .customDialInput {
          width: 68px;
          flex-shrink: 0;
          border: none;
          border-right: 1px solid #e2e8f0;
          background: #ffffff;
          padding: 12px 8px;
          font-size: 15px;
          font-weight: 600;
          color: #111827;
          text-align: center;
          outline: none;
        }
        .phoneInput {
          flex: 1;
          min-width: 0;
          border: none;
          background: transparent;
          padding: 12px 14px;
          font-size: 15px;
          color: #111827;
          outline: none;
        }
        .autocompleteWrap {
          position: relative;
        }
        .fieldHint {
          margin: -2px 0 2px;
          font-size: 12px;
          color: #6b7280;
        }
        .searchInputWrap {
          position: relative;
          display: flex;
          align-items: center;
        }
        .searchIcon {
          position: absolute;
          left: 13px;
          width: 18px;
          height: 18px;
          color: #16a34a;
          pointer-events: none;
        }
        .searchInput {
          padding-left: 38px;
        }
        .searchStatus {
          margin-top: 6px;
          font-size: 12px;
          color: #6b7280;
        }
        .suggestionsList {
          margin-top: 8px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          max-height: 220px;
          overflow-y: auto;
          padding: 2px;
        }
        .suggestionCard {
          width: 100%;
          text-align: left;
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 12px;
          padding: 10px 12px;
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 10px;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
          transition: border-color 0.15s ease, background 0.15s ease;
        }
        .suggestionCard:hover,
        .suggestionCard:focus {
          background: #f0fdf4;
          border-color: #86efac;
          outline: none;
        }
        .sponsorAvatar {
          width: 36px;
          height: 36px;
          border-radius: 999px;
          background: #f3f4f6;
          color: #6b7280;
          font-size: 14px;
          font-weight: 700;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .sponsorAvatarActive {
          background: #16a34a;
          color: #ffffff;
        }
        .sponsorInfo {
          min-width: 0;
          flex: 1;
          display: flex;
          flex-direction: column;
          gap: 1px;
        }
        .suggName {
          font-size: 14px;
          font-weight: 700;
          color: #111827;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .suggSub {
          font-size: 12px;
          color: #6b7280;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .emptySuggest {
          padding: 12px 14px;
          font-size: 13px;
          color: #6b7280;
          text-align: center;
          background: #f9fafb;
          border: 1px solid #f1f5f9;
          border-radius: 12px;
        }
        .selectedSponsorCard {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 12px;
          background: #f0fdf4;
          border: 1.5px solid #22c55e;
        }
        .selectedName {
          font-size: 14px;
          font-weight: 700;
          color: #14532d;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .selectedMeta {
          font-size: 12px;
          color: #15803d;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .clearBtn {
          background: #ffffff;
          border: 1px solid #bbf7d0;
          border-radius: 8px;
          padding: 6px 10px;
          font-size: 12px;
          font-weight: 700;
          color: #15803d;
          cursor: pointer;
          flex-shrink: 0;
        }
        .errorBox {
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #b91c1c;
          font-size: 13px;
          font-weight: 600;
          padding: 10px 12px;
          border-radius: 10px;
        }
        .submitBtn {
          margin-top: 4px;
          width: 100%;
          padding: 13px 16px;
          border: none;
          border-radius: 12px;
          background: #16a34a;
          color: #ffffff;
          font-size: 15px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.15s ease;
        }
        .submitBtn:hover:not(:disabled) {
          background: #15803d;
        }
        .submitBtn:disabled {
          opacity: 0.65;
          cursor: not-allowed;
        }
        .successWrap {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
        }
        .successIcon {
          width: 56px;
          height: 56px;
          border-radius: 999px;
          background: #dcfce7;
          color: #16a34a;
          font-size: 28px;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 12px;
        }
        .successTitle {
          margin: 0;
          font-size: 20px;
          font-weight: 800;
          color: #14532d;
        }
        .successDesc {
          margin: 6px 0 18px;
          font-size: 14px;
          color: #4b5563;
        }
        .summaryList {
          width: 100%;
          margin: 0 0 18px;
          padding: 12px 14px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 14px;
          text-align: left;
        }
        .summaryRow {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          padding: 6px 0;
          border-bottom: 1px solid #eef2f7;
          font-size: 13px;
        }
        .summaryRow:last-child {
          border-bottom: none;
        }
        .summaryRow dt {
          color: #64748b;
          font-weight: 600;
        }
        .summaryRow dd {
          margin: 0;
          color: #0f172a;
          font-weight: 700;
          text-align: right;
        }
        .secondaryBtn {
          width: 100%;
          padding: 12px 16px;
          border-radius: 12px;
          border: 1.5px solid #16a34a;
          background: #ffffff;
          color: #15803d;
          font-size: 14px;
          font-weight: 700;
          cursor: pointer;
        }
      `}</style>
    </>
  );
}
