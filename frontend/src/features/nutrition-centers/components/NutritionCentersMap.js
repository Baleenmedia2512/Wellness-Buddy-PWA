import React, { useState, useEffect, useRef, useCallback } from 'react';
import { RefreshCw, MapPin, X, Calendar as CalendarIcon, ChevronLeft, ChevronRight, Search, Pencil, Plus, Phone, MessageCircle, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import LoadingSpinner from '../../../shared/components/LoadingSpinner';
import CustomAlertModal from '../../../shared/components/CustomAlertModal';
import { openWhatsAppChat } from '../../../shared/utils/phoneContactActions.js';
import { telHref } from '../../../shared/domain/phoneContact.js';
import { debugLog } from '../../../shared/utils/logger.js';
import { loadGoogleMaps } from '../services/googleMapsLoader';
import AttendeeListModal from './AttendeeListModal';
import { TeamMemberProfileModal } from '../../../shared/components/TeamMemberProfileModal';
import { resolveDiaryTimezone } from '../../diary/utils/diaryTimezone';
import { getApiBaseUrl } from '../../../config/api.config.js';
import { lookup as lookupUser } from '../../user/services/user.api.js';
import { unregister as unregisterCenter } from '../services/centers.api.js';
import {
  applySavedCenter,
  omitRemovedCenters,
  savedCenterTotalRecords,
  toClubListRow,
} from '../domain/centerListRefresh.js';
import { firstIncompleteOwnedCentre } from '../domain/centreCompleteness.rules.js';
import { cardAreaCity, formatAreaCity } from '../domain/placeAreaCity.js';
import { geocodeAreaCity } from '../services/geocodeAreaCity.js';

// --- Single Day Picker ---
const SingleDayPicker = ({ selectedDate, onSelect, onClose }) => {
  const [currentMonth, setCurrentMonth] = useState(selectedDate || new Date());

  const daysInMonth = (date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const getFirstDay = (date) => new Date(date.getFullYear(), date.getMonth(), 1).getDay();

  const isFuture = (day) => {
    const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
    return d > new Date();
  };

  const isSelected = (day) => {
    if (!selectedDate) return false;
    const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
    return d.toDateString() === selectedDate.toDateString();
  };

  const blanks = Array(getFirstDay(currentMonth)).fill(null);
  const days = Array.from({ length: daysInMonth(currentMonth) }, (_, i) => i + 1);

  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="absolute top-2 left-0 right-0 bg-white rounded-xl shadow-2xl border border-gray-100 p-4 z-[60] max-w-sm mx-auto"
    >
      <div className="flex items-center justify-between mb-4">
        <button onClick={() => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1))} className="p-2 hover:bg-gray-100 rounded-lg">
          <ChevronLeft className="w-5 h-5 text-gray-600" />
        </button>
        <h3 className="font-semibold text-gray-800 text-sm">
          {currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
        </h3>
        <button onClick={() => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1))} className="p-2 hover:bg-gray-100 rounded-lg">
          <ChevronRight className="w-5 h-5 text-gray-600" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 mb-2">
        {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => (
          <div key={d} className="text-center text-xs font-medium text-gray-500 py-1">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {blanks.map((_, i) => <div key={`b${i}`} className="aspect-square" />)}
        {days.map(day => (
          <button
            key={day}
            onClick={() => !isFuture(day) && onSelect(new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day))}
            disabled={isFuture(day)}
            className={`aspect-square flex items-center justify-center text-sm rounded-lg transition-all ${
              isFuture(day) ? 'text-gray-300 cursor-not-allowed'
              : isSelected(day) ? 'bg-green-600 text-white font-bold shadow-md'
              : 'hover:bg-gray-100 text-gray-700'
            }`}
          >
            {day}
          </button>
        ))}
      </div>
    </motion.div>
  );
};

const PAGE_SIZE = 20;

const NutritionCentersMap = ({
  user,
  onBack,
  onEditCenter,
  onRegisterCenter,
  onForceCompleteCenter,
  embedded = false,
  tabVisitKey = 0,
  mineFocusKey = 0,
  savedCenter = null,
  onSavedCenterConsumed,
}) => {
  const [centers, setCenters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [currentUserId, setCurrentUserId] = useState(null);
  const [error, setError] = useState(null);
  const [teamFilter, setTeamFilter] = useState('self'); // 'self' | 'direct' | 'full'
  const [dateRange, setDateRange] = useState('today'); // 'today' | 'yesterday' | 'custom'
  const [customDate, setCustomDate] = useState(null); // single Date object for custom
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [mapLoaded, setMapLoaded] = useState(false);
  const [resolvedPlaces, setResolvedPlaces] = useState({});
  const [showStreetView, setShowStreetView] = useState(false);
  const [streetViewLoading, setStreetViewLoading] = useState(false);
  const [selectedCenter, setSelectedCenter] = useState(null);
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [attendeeModal, setAttendeeModal] = useState({ isOpen: false, center: null });
  const [profileUserId, setProfileUserId] = useState(null);
  const [deleteModal, setDeleteModal] = useState({ isOpen: false, center: null });
  const [deletingCenterId, setDeletingCenterId] = useState(null);
  const [pagination, setPagination] = useState({
    totalRecords: 0,
    currentPage: 0,
    hasNextPage: false,
    totalAttendance: 0,
    attendedCenters: [],
  });

  const mapRef = useRef(null);
  const googleMapRef = useRef(null);
  const panoramaRef = useRef(null);
  const streetViewRef = useRef(null);
  const markersRef = useRef([]);
  const markersMapRef = useRef({}); // Map center.id to marker
  const infoWindowRef = useRef(null);
  const fetchAbortRef = useRef(null);
  const resolvedUserIdRef = useRef(null);
  /** Cache pages: `${teamFilter}|${start}|${end}|${search}|${page}` → payload */
  const pageCacheRef = useRef(new Map());
  const inFlightKeyRef = useRef(null);
  const listSentinelRef = useRef(null);
  /** Clubs deleted in this visit. A stale refetch must not paint them again. */
  const removedCenterIdsRef = useRef(new Set());
  const seenVisitKeyRef = useRef(tabVisitKey);
  const seenMineFocusRef = useRef(mineFocusKey);
  const centersRef = useRef(centers);
  const teamFilterRef = useRef(teamFilter);
  const paginationRef = useRef(pagination);
  const appliedSaveTokenRef = useRef(null);
  /** Next filter refetch should keep the club we just painted. */
  const preserveListOnNextFetchRef = useRef(false);
  /** Avoid re-opening the same incomplete club until the user leaves Mine / saves. */
  const promptedIncompleteIdRef = useRef(null);
  const mapLoadedRef = useRef(mapLoaded);
  const fetchCentersRef = useRef(null);
  const onSavedCenterConsumedRef = useRef(onSavedCenterConsumed);
  const onForceCompleteCenterRef = useRef(onForceCompleteCenter);
  const aliveRef = useRef(true);
  centersRef.current = centers;
  teamFilterRef.current = teamFilter;
  paginationRef.current = pagination;
  mapLoadedRef.current = mapLoaded;
  onSavedCenterConsumedRef.current = onSavedCenterConsumed;
  onForceCompleteCenterRef.current = onForceCompleteCenter;

  const apiBaseUrl = getApiBaseUrl();
  const GOOGLE_MAPS_API_KEY = process.env.REACT_APP_GOOGLE_MAPS_API_KEY || '';

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    if (!mapLoaded) return undefined;
    let cancelled = false;
    centers.forEach((center) => {
      if (formatAreaCity(center.area, center.city)) return;
      geocodeAreaCity(center.latitude, center.longitude).then((place) => {
        if (cancelled || !formatAreaCity(place.area, place.city)) return;
        setResolvedPlaces((prev) => (prev[center.id] ? prev : { ...prev, [center.id]: place }));
      });
    });
    return () => { cancelled = true; };
  }, [centers, mapLoaded]);

  // Load Google Maps script
  useEffect(() => {
    if (!GOOGLE_MAPS_API_KEY) {
      setError('Google Maps API key is missing. Please configure REACT_APP_GOOGLE_MAPS_API_KEY in your environment.');
      setLoading(false);
      return;
    }

    loadGoogleMaps(GOOGLE_MAPS_API_KEY)
      .then(() => setMapLoaded(true))
      .catch((err) => {
        setError(err?.message || 'Google Maps could not load. Please refresh the page.');
        setLoading(false);
      });

    return () => {
      // Cleanup markers safely
      if (markersRef.current && markersRef.current.length > 0) {
        markersRef.current.forEach(marker => {
          if (marker && marker.setMap) {
            marker.setMap(null);
          }
        });
        markersRef.current = [];
      }
    };
  }, [GOOGLE_MAPS_API_KEY]);

  // Initialize map when Google Maps is loaded
  useEffect(() => {
    if (mapLoaded && mapRef.current && !googleMapRef.current) {
      // Verify Google Maps API is available
      if (!window.google || !window.google.maps || !window.google.maps.Map) {
        setMapLoaded(false);
        setError('Google Maps API is not available. Please refresh the page.');
        setLoading(false);
        return;
      }

      try {
        // Default center (will be adjusted when centers load)
        const map = new window.google.maps.Map(mapRef.current, {
          center: { lat: 0, lng: 0 },
          zoom: 2,
          mapTypeControl: true,
          streetViewControl: false,
          fullscreenControl: true,
        });

        googleMapRef.current = map;
        infoWindowRef.current = new window.google.maps.InfoWindow();
      } catch (err) {
        console.error('Error initializing map:', err);
        setMapLoaded(false);
        setError(err?.message ? `Failed to initialize map: ${err.message}` : 'Failed to initialize map. Please refresh the page.');
        setLoading(false);
      }
    }
  }, [mapLoaded]);

  // Resolve and cache the current user's numeric ID (needed to show edit button only on own centres)
  useEffect(() => {
    const fromUser = user?.id || user?.userId || user?.UserId;
    if (fromUser) {
      resolvedUserIdRef.current = Number(fromUser);
      setCurrentUserId(Number(fromUser));
      return undefined;
    }
    if (!user?.email) {
      resolvedUserIdRef.current = null;
      setCurrentUserId(null);
      return undefined;
    }
    let cancelled = false;
    lookupUser(user.email, { method: 'GET' })
      .then((data) => {
        if (cancelled || !data?.success) return;
        resolvedUserIdRef.current = Number(data.userId);
        setCurrentUserId(Number(data.userId));
      })
      .catch(() => {
        if (!cancelled) {
          resolvedUserIdRef.current = null;
          setCurrentUserId(null);
        }
      });
    return () => { cancelled = true; };
  }, [user]);

  const resolveUserId = useCallback(async () => {
    if (resolvedUserIdRef.current) return resolvedUserIdRef.current;
    const fromUser = user?.id || user?.userId || user?.UserId;
    if (fromUser) {
      resolvedUserIdRef.current = Number(fromUser);
      return resolvedUserIdRef.current;
    }
    if (!user?.email) throw new Error('User not found');
    const data = await lookupUser(user.email, { method: 'GET' });
    if (!data?.success) throw new Error('User not found');
    resolvedUserIdRef.current = Number(data.userId);
    setCurrentUserId(Number(data.userId));
    return resolvedUserIdRef.current;
  }, [user]);

  // Fetch nutrition centres (abortable + paginated + page cache)
  const buildDateParams = useCallback(() => {
    const pad = (n) => String(n).padStart(2, '0');
    const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const now = new Date();
    const todayStr = localDate(now);
    const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yesterdayStr = localDate(yesterdayDate);

    let dateParam = dateRange;
    let startParam = todayStr;
    let endParam = todayStr;
    if (dateRange === 'custom' && customDate) {
      dateParam = 'custom';
      startParam = localDate(customDate);
      endParam = localDate(customDate);
    } else if (dateRange === 'yesterday') {
      startParam = yesterdayStr;
      endParam = yesterdayStr;
    }
    return { dateParam, startParam, endParam };
  }, [dateRange, customDate]);

  const fetchCenters = useCallback(async ({
    signal,
    page = 1,
    append = false,
    bustCache = false,
  } = {}) => {
    if (!user) return;

    const { dateParam, startParam, endParam } = buildDateParams();
    const search = debouncedSearch;
    const cacheKey = `${teamFilter}|${startParam}|${endParam}|${search}|${page}`;

    if (!bustCache && pageCacheRef.current.has(cacheKey)) {
      const cached = pageCacheRef.current.get(cacheKey);
      const cachedRows = omitRemovedCenters(cached.data, removedCenterIdsRef.current);
      setPagination(cached.pagination);
      setCenters((prev) => {
        if (!append) return cachedRows;
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...cachedRows.filter((c) => !seen.has(c.id))];
      });
      setLoading(false);
      setLoadingMore(false);
      return cached;
    }

    if (!bustCache && inFlightKeyRef.current === cacheKey) return null;
    inFlightKeyRef.current = cacheKey;

    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);

    try {
      const userId = await resolveUserId();
      if (signal?.aborted) return null;

      const scope = teamFilter === 'all' ? 'all' : 'team';
      const params = new URLSearchParams({
        userId: String(userId),
        teamFilter,
        scope,
        dateRange: dateParam,
        startDate: startParam,
        endDate: endParam,
        page: String(page),
        limit: String(PAGE_SIZE),
      });
      if (search) params.set('search', search);

      const response = await fetch(
        `${apiBaseUrl}/api/nutrition-centers?${params}`,
        { signal },
      );

      const result = await response.json();
      if (signal?.aborted) return null;

      if (!response.ok || !result.success) {
        const apiMsg = result.message || result.error?.message || result.error;
        throw new Error(
          typeof apiMsg === 'string' && apiMsg.trim()
            ? apiMsg.trim()
            : 'Failed to load clubs. Please try again.',
        );
      }

      const rawRows = Array.isArray(result.data) ? result.data : [];
      const pageData = omitRemovedCenters(rawRows, removedCenterIdsRef.current);
      const hiddenCount = rawRows.length - pageData.length;
      let meta = result.pagination || {
        totalRecords: pageData.length,
        currentPage: page,
        pageSize: PAGE_SIZE,
        hasNextPage: false,
        totalAttendance: pageData.reduce((s, c) => s + (c.todayAttendance || 0), 0),
        attendedCenters: pageData
          .filter((c) => (c.todayAttendance || 0) > 0)
          .map((c) => ({ id: c.id, center_name: c.center_name, todayAttendance: c.todayAttendance })),
      };
      if (hiddenCount > 0) {
        meta = {
          ...meta,
          totalRecords: Math.max(0, (meta.totalRecords || rawRows.length) - hiddenCount),
        };
      }

      pageCacheRef.current.set(cacheKey, { data: pageData, pagination: meta });
      setPagination(meta);
      setCenters((prev) => {
        if (!append) return pageData;
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...pageData.filter((c) => !seen.has(c.id))];
      });
      return { data: pageData, pagination: meta };
    } catch (err) {
      if (err?.name === 'AbortError') return null;
      console.error('Error fetching centers:', err);
      setError(err?.message || 'Failed to load clubs. Please try again.');
      return null;
    } finally {
      if (inFlightKeyRef.current === cacheKey) inFlightKeyRef.current = null;
      if (!signal?.aborted) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [user, teamFilter, debouncedSearch, apiBaseUrl, resolveUserId, buildDateParams]);
  fetchCentersRef.current = fetchCenters;

  const confirmDeleteCenter = useCallback(async () => {
    const center = deleteModal.center;
    if (!center?.id) return;
    setDeleteModal({ isOpen: false, center: null });
    setDeletingCenterId(center.id);
    const dropDeletedClub = () => {
      removedCenterIdsRef.current.add(center.id);
      pageCacheRef.current.clear();
      fetchAbortRef.current?.abort();
      inFlightKeyRef.current = null;
      setCenters((prev) => prev.filter((c) => c.id !== center.id));
      setPagination((prev) => ({
        ...prev,
        totalRecords: Math.max(0, (prev.totalRecords || 1) - 1),
      }));
    };
    try {
      const userId = await resolveUserId();
      const result = await unregisterCenter({ centerId: center.id, userId });
      if (!result?.success) {
        throw new Error(result?.message || 'Failed to delete club');
      }
      dropDeletedClub();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      await fetchCenters({ signal: controller.signal, page: 1, bustCache: true });
    } catch (err) {
      const msg = err?.message || 'Failed to delete club. Please try again.';
      if (/center not found/i.test(msg)) {
        dropDeletedClub();
        setError(null);
      } else {
        setError(msg);
      }
    } finally {
      setDeletingCenterId(null);
    }
  }, [deleteModal.center, resolveUserId, fetchCenters]);

  // Open Street View for a center
  const openStreetView = (center) => {
    debugLog('🗺️ Opening Street View for:', center.center_name, center);
    debugLog('📍 Coordinates:', center.latitude, center.longitude);
    debugLog('📍 Google Maps available:', !!window.google?.maps);
    debugLog('📍 StreetViewPanorama available:', !!window.google?.maps?.StreetViewPanorama);
    
    if (!window.google || !window.google.maps) {
      alert('Google Maps is not loaded yet. Please wait a moment and try again.');
      return;
    }
    
    setSelectedCenter(center);
    setShowStreetView(true);
  };

  // Initialize Street View when overlay is shown
  useEffect(() => {
    if (showStreetView && selectedCenter && panoramaRef.current && window.google && window.google.maps) {
      debugLog('🏗️ Initializing Street View...');
      
      const position = {
        lat: parseFloat(selectedCenter.latitude),
        lng: parseFloat(selectedCenter.longitude),
      };

      try {
        // Create Street View panorama
        const panorama = new window.google.maps.StreetViewPanorama(
          panoramaRef.current,
          {
            position: position,
            pov: { heading: 0, pitch: 0 },
            zoom: 1,
            addressControl: true,
            fullscreenControl: true,
            motionTrackingControl: false,
            enableCloseButton: false,
          }
        );

        // Add marker to show club location
        const marker = new window.google.maps.Marker({
          position: position,
          map: panorama,
          title: selectedCenter.center_name,
          label: {
            text: '📍',
            fontSize: '24px',
          },
          icon: {
            path: window.google.maps.SymbolPath.CIRCLE,
            scale: 15,
            fillColor: '#10b981',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 3,
          },
        });

        // Add info window for marker
        const infoWindow = new window.google.maps.InfoWindow({
          content: `
            <div style="padding: 8px;">
              <h3 style="margin: 0 0 4px 0; font-weight: bold; color: #1f2937;">${selectedCenter.center_name}</h3>
              <p style="margin: 0; font-size: 12px; color: #6b7280;">Owner: ${selectedCenter.ownerName}</p>
            </div>
          `,
        });

        marker.addListener('click', () => {
          infoWindow.open(panorama, marker);
        });

        // Auto-open info window
        setTimeout(() => {
          infoWindow.open(panorama, marker);
        }, 500);

        streetViewRef.current = panorama;
        debugLog('✅ Street View initialized successfully with marker');
      } catch (err) {
        console.error('❌ Error initializing Street View:', err);
      }
    }
  }, [showStreetView, selectedCenter]);

  // Close Street View
  const closeStreetView = () => {
    setShowStreetView(false);
    setSelectedCenter(null);
    streetViewRef.current = null;
  };

  // Open WhatsApp helper function
  const openWhatsApp = (phoneNumber) => openWhatsAppChat(phoneNumber);

  // View center on map - Simple function to zoom and show details
  const viewCenterOnMap = (center) => {
    if (!googleMapRef.current || !window.google || !window.google.maps) return;

    const position = {
      lat: parseFloat(center.latitude),
      lng: parseFloat(center.longitude),
    };

    // Center and zoom to the selected center
    googleMapRef.current.setCenter(position);
    googleMapRef.current.setZoom(16);

    // Find and trigger the marker's click event to show info window
    const marker = markersMapRef.current[center.id];
    if (marker) {
      window.google.maps.event.trigger(marker, 'click');
    }

    // Scroll map into view
    if (mapRef.current) {
      mapRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Render markers only for currently loaded (visible list) centres — not the full team set
  const renderMarkers = useCallback((centersData, dateLabel = 'Today', { fitBounds = true } = {}) => {
    if (!googleMapRef.current || !window.google || !window.google.maps) return;

    // Clear existing markers
    markersRef.current.forEach(marker => {
      if (marker && marker.setMap) {
        marker.setMap(null);
      }
    });
    markersRef.current = [];
    markersMapRef.current = {};
    if (infoWindowRef.current) {
      infoWindowRef.current.close();
    }

    if (!centersData || centersData.length === 0) {
      if (fitBounds) {
        googleMapRef.current.setCenter({ lat: 0, lng: 0 });
        googleMapRef.current.setZoom(2);
      }
      return;
    }

    const bounds = new window.google.maps.LatLngBounds();

    centersData.forEach((center) => {
      const lat = parseFloat(center.latitude);
      const lng = parseFloat(center.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      const position = { lat, lng };

      const marker = new window.google.maps.Marker({
        position,
        map: googleMapRef.current,
        title: center.center_name,
        animation: window.google.maps.Animation.DROP,
        icon: {
          path: window.google.maps.SymbolPath.CIRCLE,
          scale: 10,
          fillColor: center.attendancePercentage >= 50 ? '#10b981' : '#f59e0b',
          fillOpacity: 0.9,
          strokeColor: '#ffffff',
          strokeWeight: 2,
        },
      });

      const infoContent = `
        <div style="padding: 8px; max-width: 250px;">
          <h3 style="margin: 0 0 8px 0; font-weight: bold; color: #1f2937;">${center.center_name}</h3>
          <p style="margin: 4px 0; font-size: 13px; color: #6b7280;">
            <strong>Owner:</strong> ${center.ownerName}
          </p>
          <p style="margin: 4px 0; font-size: 13px; color: #6b7280;">
            <strong>${dateLabel} Attendance:</strong> ${center.todayAttendance || 0}
          </p>
          <div style="margin-top: 12px; display: flex; flex-direction: column; gap: 8px;">
            <button 
              onclick="window.openStreetViewForCenter(${center.id})" 
              style="padding: 8px 12px; background: #3b82f6; color: white; border: none; border-radius: 6px; font-size: 13px; cursor: pointer; font-weight: 500;"
            >
              👁️ View Street View
            </button>
            ${center.owner_phone ? `
              <p style="margin: 4px 0; font-size: 13px; color: #6b7280;">
                <strong>Phone:</strong> ${center.owner_phone}
              </p>
              <div style="display: flex; gap: 8px; justify-content: center;">
                <a href="${telHref(center.owner_phone)}" style="flex:1; padding: 8px 10px; background: #10b981; color: white; text-decoration: none; border-radius: 8px; text-align: center; font-size: 13px; font-weight: 600;" title="Call">Call</a>
                <button onclick="window.openWhatsAppForCenter('${String(center.owner_phone).replace(/[^0-9+]/g, '')}')" style="flex:1; padding: 8px 10px; background: #25D366; color: white; border: none; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer;" title="WhatsApp">WhatsApp</button>
              </div>
            ` : ''}
          </div>
        </div>
      `;

      marker.addListener('click', () => {
        infoWindowRef.current.setContent(infoContent);
        infoWindowRef.current.open(googleMapRef.current, marker);
      });

      markersRef.current.push(marker);
      markersMapRef.current[center.id] = marker;
      bounds.extend(position);
    });

    if (fitBounds && markersRef.current.length > 0) {
      googleMapRef.current.fitBounds(bounds);
      if (centersData.length === 1) {
        googleMapRef.current.setZoom(14);
      }
    }
  }, []);

  // Sync map markers to currently loaded centres only
  useEffect(() => {
    if (!mapLoaded || !googleMapRef.current) return;
    const dateLabel = dateRange === 'yesterday' ? 'Yesterday'
      : dateRange === 'custom' && customDate
      ? customDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      : 'Today';
    renderMarkers(centers, dateLabel, { fitBounds: pagination.currentPage <= 1 });
  }, [centers, mapLoaded, dateRange, customDate, renderMarkers, pagination.currentPage]);

  // Reset + fetch page 1 when filters change (uses cache when switching My/Direct/Full).
  // A new club-tab visit or a fresh registration bypasses that cache.
  useEffect(() => {
    if (!mapLoaded || !user) return undefined;

    const visitChanged = seenVisitKeyRef.current !== tabVisitKey;
    const mineChanged = seenMineFocusRef.current !== mineFocusKey;
    seenVisitKeyRef.current = tabVisitKey;
    seenMineFocusRef.current = mineFocusKey;
    if (mineChanged && mineFocusKey) setTeamFilter('self');
    if (visitChanged || mineChanged) {
      pageCacheRef.current.clear();
      inFlightKeyRef.current = null;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    const preserveList = preserveListOnNextFetchRef.current;
    if (preserveList) preserveListOnNextFetchRef.current = false;

    if (!preserveList) {
      setCenters([]);
      setPagination({
        totalRecords: 0,
        currentPage: 0,
        hasNextPage: false,
        totalAttendance: 0,
        attendedCenters: [],
      });
    }

    const timer = setTimeout(() => {
      fetchCenters({
        signal: controller.signal,
        page: 1,
        append: false,
        bustCache: visitChanged || mineChanged || preserveList,
      });
    }, 50);

    return () => {
      clearTimeout(timer);
      controller.abort();
      if (fetchAbortRef.current === controller) fetchAbortRef.current = null;
    };
  }, [mapLoaded, user, teamFilter, dateRange, customDate, debouncedSearch, tabVisitKey, mineFocusKey, fetchCenters]);

  // Reset the one-shot incomplete prompt when Mine / tab is revisited.
  useEffect(() => {
    promptedIncompleteIdRef.current = null;
  }, [tabVisitKey, mineFocusKey]);

  // Existing clubs created before code/hours/facilities/photos: force owner to fill once.
  useEffect(() => {
    if (typeof onForceCompleteCenterRef.current !== 'function') return;
    if (loading || teamFilter !== 'self' || !currentUserId) return;
    const incomplete = firstIncompleteOwnedCentre(centers, currentUserId);
    if (!incomplete) {
      promptedIncompleteIdRef.current = null;
      return;
    }
    if (promptedIncompleteIdRef.current === incomplete.id) return;
    promptedIncompleteIdRef.current = incomplete.id;
    onForceCompleteCenterRef.current(incomplete);
  }, [centers, currentUserId, loading, teamFilter]);

  // Paint a create/update on My Club as soon as the write returns.
  // Attendance for the rest of the list refreshes behind that row.
  useEffect(() => {
    const token = savedCenter?.savedToken;
    if (!savedCenter?.id || token == null) return undefined;
    if (appliedSaveTokenRef.current === token) return undefined;
    appliedSaveTokenRef.current = token;

    const ownerName = user?.UserName
      || user?.userName
      || user?.name
      || user?.displayName
      || '';
    const row = toClubListRow(savedCenter, ownerName);
    if (!row) return undefined;

    const onMine = teamFilterRef.current === 'self';
    const base = onMine ? centersRef.current : [];
    const next = applySavedCenter(base, row);
    const totalRecords = savedCenterTotalRecords(
      paginationRef.current.totalRecords,
      base,
      row,
      !onMine,
    );

    pageCacheRef.current.clear();
    inFlightKeyRef.current = null;
    setCenters(next);
    setPagination((prev) => ({
      ...prev,
      totalRecords,
      currentPage: Math.max(prev.currentPage || 1, 1),
      hasNextPage: onMine ? prev.hasNextPage : false,
    }));
    setLoading(false);
    onSavedCenterConsumedRef.current?.();

    // The list effect clears rows when the map becomes ready or the tab
    // switches to My Club. Keep the row we just painted through that pass.
    if (!onMine || !mapLoadedRef.current) {
      preserveListOnNextFetchRef.current = true;
    }
    if (!onMine) {
      setTeamFilter('self');
      return undefined;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    fetchCentersRef.current?.({
      signal: controller.signal,
      page: 1,
      append: false,
      bustCache: true,
    });
    return () => {
      if (!aliveRef.current) {
        controller.abort();
        if (fetchAbortRef.current === controller) fetchAbortRef.current = null;
      }
    };
    // Re-run only for a new save. user is the one from that render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedCenter]);

  useEffect(() => () => {
    aliveRef.current = false;
  }, []);

  const handleRefresh = useCallback(() => {
    pageCacheRef.current.clear();
    fetchAbortRef.current?.abort();
    inFlightKeyRef.current = null;
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setCenters([]);
    fetchCenters({ signal: controller.signal, page: 1, append: false, bustCache: true });
  }, [fetchCenters]);

  const loadMoreCenters = useCallback(() => {
    if (loading || loadingMore) return;
    if (!pagination.hasNextPage) return;
    const nextPage = (pagination.currentPage || 1) + 1;
    fetchCenters({ page: nextPage, append: true });
  }, [loading, loadingMore, pagination, fetchCenters]);

  // Infinite scroll for the centres list (page scroll container)
  useEffect(() => {
    const sentinel = listSentinelRef.current;
    if (!sentinel) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMoreCenters();
      },
      { root: null, rootMargin: '240px', threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMoreCenters, centers.length]);

  // Set up global functions for info window buttons
  useEffect(() => {
    window.openStreetViewForCenter = (centerId) => {
      const center = centers.find(c => c.id === centerId);
      if (center) {
        openStreetView(center);
        infoWindowRef.current?.close();
      }
    };

    window.openWhatsAppForCenter = (phoneNumber) => {
      openWhatsApp(phoneNumber);
      infoWindowRef.current?.close();
    };

    return () => {
      delete window.openStreetViewForCenter;
      delete window.openWhatsAppForCenter;
    };
  }, [centers]);

  // ── Derived date strings for the attendee modal ───────────────────────────
  const pad = (n) => String(n).padStart(2, '0');
  const localDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const _now = new Date();
  const _todayStr = localDateStr(_now);
  const _yesterdayStr = localDateStr(new Date(_now.getFullYear(), _now.getMonth(), _now.getDate() - 1));
  const activeDateLabel = dateRange === 'yesterday' ? 'Yesterday'
    : dateRange === 'custom' && customDate
    ? customDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : 'Today';
  const activeDateStart = dateRange === 'yesterday' ? _yesterdayStr
    : dateRange === 'custom' && customDate ? localDateStr(customDate)
    : _todayStr;
  const activeDateEnd = activeDateStart;

  return (
    <div
      className={embedded ? 'min-h-full pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))]' : 'fixed inset-0 z-50 overflow-auto pb-20'}
      style={{ backgroundColor: 'var(--wv-page)' }}
    >
      {/* Header */}
      <div
        className="sticky top-0 z-40 shadow-md safe-top"
        style={{ backgroundColor: 'var(--wv-page-bar)', borderBottom: '1px solid var(--wv-page-line)' }}
      >
        {/* Row 1: Back + Title + Refresh */}
        <div className="max-w-4xl mx-auto px-3 xs:px-4 pt-2 xs:pt-3 pb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 xs:gap-3 min-w-0 flex-1">
            <div className="min-w-0">
              <h1 className="text-sm xs:text-base font-bold text-gray-900 truncate">Physical Club Report</h1>
              {/* <p className="text-[10px] xs:text-xs text-green-900/70 truncate">View club locations & attendance</p> */}
            </div>
          </div>
          <TouchFeedbackButton
            onClick={handleRefresh}
            disabled={loading}
            className="p-2 hover:bg-white/20 rounded-full disabled:opacity-50 transition-colors"
            ariaLabel="Refresh"
          >
            <RefreshCw className={`h-5 w-5 text-green-900 ${loading ? 'animate-spin' : ''}`} />
          </TouchFeedbackButton>
        </div>

        {/* Row 2: Date filter pills (same as all pages) */}
        <div className="max-w-4xl mx-auto px-4 pb-2 relative">
          <div
            className="flex gap-1.5 overflow-x-auto scrollbar-hide justify-center flex-wrap"
            style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {[
              { value: 'today', label: 'Today' },
              { value: 'yesterday', label: 'Yesterday' },
            ].map((range) => (
              <TouchFeedbackButton
                key={range.value}
                onClick={() => { setDateRange(range.value); setShowDatePicker(false); }}
                className={`whitespace-nowrap px-4 py-1.5 rounded-full text-xs font-medium transition-all border ${
                  dateRange === range.value
                    ? 'bg-green-700 text-white border-green-700 shadow-md'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                {range.label}
              </TouchFeedbackButton>
            ))}
            <TouchFeedbackButton
              onClick={() => setShowDatePicker(!showDatePicker)}
              className={`whitespace-nowrap px-4 py-1.5 rounded-full text-xs font-medium transition-all border flex items-center gap-1.5 ${
                dateRange === 'custom'
                  ? 'bg-green-700 text-white border-green-700 shadow-md'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <CalendarIcon className="h-3.5 w-3.5" />
              {dateRange === 'custom' && customDate
                ? customDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                : 'Custom'}
            </TouchFeedbackButton>
          </div>

          {/* Single-day Calendar Picker */}
          <AnimatePresence>
            {showDatePicker && (
              <SingleDayPicker
                selectedDate={customDate}
                onSelect={(date) => {
                  setCustomDate(date);
                  setDateRange('custom');
                  setShowDatePicker(false);
                }}
                onClose={() => setShowDatePicker(false)}
              />
            )}
          </AnimatePresence>
        </div>

        {/* Row 3: Team tabs — white pill segment */}
        <div className="max-w-4xl mx-auto px-3 xs:px-4 pb-2">
          <div className="bg-white rounded-xl px-1 xs:px-2 py-1.5 flex gap-0.5 xs:gap-1">
            {[
              ['self', 'My Club', 'Mine'],
              ['direct', 'Direct Team', 'Direct'],
              ['full', 'Full Team', 'Full'],
            ].map(([val, label, short]) => (
              <TouchFeedbackButton
                key={val}
                onClick={() => setTeamFilter(val)}
                className={`flex-1 py-1.5 rounded-lg text-[10px] xs:text-xs font-semibold transition-all min-w-0 px-0.5 xs:px-1 ${
                  teamFilter === val
                    ? 'bg-green-600 text-white shadow-sm'
                    : 'text-green-800 hover:bg-green-50'
                }`}
              >
                <span className="hidden xs:inline">{label}</span>
                <span className="xs:hidden">{short}</span>
              </TouchFeedbackButton>
            ))}
          </div>
        </div>

        {/* Row 4: Search bar */}
        <div className="max-w-4xl mx-auto px-3 xs:px-4 pb-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search club or owner name..."
              className="w-full pl-9 pr-9 py-2 rounded-full border border-white/60 bg-white text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:border-green-500 focus:ring-1 focus:ring-green-500"
            />
            {searchQuery.length > 0 && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Map Container */}
      <div className="max-w-4xl mx-auto p-4 pt-4">
        {loading && !mapLoaded ? (
          <div className="flex flex-col items-center justify-center h-96 bg-white rounded-lg shadow-md">
            <LoadingSpinner />
            <p className="mt-4 text-gray-600">Loading map...</p>
          </div>
        ) : !mapLoaded && error ? (
          <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-center">
            <p className="text-red-600 font-medium">{error}</p>
            <TouchFeedbackButton
              onClick={handleRefresh}
              className="mt-4 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700"
            >
              Try Again
            </TouchFeedbackButton>
          </div>
        ) : (
          <>
            {/* List/action errors stay visible without wiping the map + club list */}
            {error ? (
              <div className="mb-4 bg-red-50 border border-red-200 rounded-lg p-4 flex flex-col xs:flex-row xs:items-center gap-3">
                <p className="flex-1 text-red-700 text-sm font-medium">{error}</p>
                <div className="flex gap-2 shrink-0">
                  <TouchFeedbackButton
                    onClick={handleRefresh}
                    className="px-3 py-1.5 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700"
                  >
                    Try Again
                  </TouchFeedbackButton>
                  <TouchFeedbackButton
                    onClick={() => setError(null)}
                    className="px-3 py-1.5 bg-white border border-red-200 text-red-700 text-sm font-medium rounded-lg hover:bg-red-50"
                  >
                    Dismiss
                  </TouchFeedbackButton>
                </div>
              </div>
            ) : null}
            {/* Map — compact by default, fullscreen overlay when expanded */}
            <div
              className={mapFullscreen
                ? 'fixed inset-0 z-[55] flex flex-col bg-black'
                : 'relative rounded-xl overflow-hidden shadow-lg border border-green-200'}
            >
              {/* Fullscreen top bar */}
              {mapFullscreen && (
                <div className="flex items-center justify-between px-4 py-3 bg-black/80 flex-shrink-0">
                  <span className="text-white font-semibold text-sm">Physical Club Map</span>
                  <TouchFeedbackButton
                    onClick={() => setMapFullscreen(false)}
                    className="p-2 bg-white/20 hover:bg-white/30 rounded-full"
                    ariaLabel="Close fullscreen map"
                  >
                    <X className="h-5 w-5 text-white" />
                  </TouchFeedbackButton>
                </div>
              )}

              {/* The actual map div — always mounted so Google Maps stays attached */}
              <div
                ref={mapRef}
                className={mapFullscreen ? 'flex-1 w-full' : 'w-full h-52'}
              />

              {/* "View Full Map" button shown only in compact mode */}
              {!mapFullscreen && (
                <TouchFeedbackButton
                  onClick={() => setMapFullscreen(true)}
                  className="absolute bottom-2 right-2 flex items-center gap-1.5 px-3 py-1.5 bg-white/90 hover:bg-white rounded-full shadow text-xs font-semibold text-green-800 border border-green-200 transition-colors"
                  ariaLabel="View full map"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4h4M16 4h4v4M4 16v4h4M16 20h4v-4" />
                  </svg>
                  View Full Map
                </TouchFeedbackButton>
              )}
            </div>
            
            {/* Centres List */}
            <div className="mt-4 space-y-2 pb-24">
              {(() => {
                const totalAttendance = pagination.totalAttendance
                  ?? centers.reduce((sum, c) => sum + (c.todayAttendance || 0), 0);
                const totalCount = pagination.totalRecords || centers.length;
                const dateLabel = dateRange === 'yesterday' ? 'Yesterday'
                  : dateRange === 'custom' && customDate
                  ? customDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                  : 'Today';
                return (
                  <>
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <h2 className="text-lg font-bold text-gray-800">
                        Centres ({debouncedSearch ? `${centers.length}/` : ''}{totalCount})
                      </h2>
                      {totalCount > 0 && totalAttendance > 0 ? (
                        <button
                          onClick={() => setAttendeeModal({ isOpen: true, center: null })}
                          className="text-xs font-semibold bg-green-100 text-green-700 px-2.5 py-1 rounded-full active:bg-green-200 transition-colors"
                          aria-label={`View all ${totalAttendance} attendees`}
                        >
                          {totalAttendance} attended {dateLabel}
                        </button>
                      ) : totalCount > 0 ? (
                        <span className="text-xs font-semibold bg-gray-100 text-gray-500 px-2.5 py-1 rounded-full">
                          0 attended {dateLabel}
                        </span>
                      ) : null}
                    </div>
                    {loading && centers.length === 0 ? (
                      <div className="space-y-2">
                        {Array.from({ length: 4 }).map((_, i) => (
                          <div key={i} className="bg-white rounded-2xl border border-gray-200 p-4 animate-pulse h-28" />
                        ))}
                      </div>
                    ) : centers.length === 0 ? (
                      <div className="bg-white rounded-lg p-6 text-center shadow-sm">
                        <MapPin className="h-12 w-12 text-gray-300 mx-auto mb-2" />
                        <p className="text-gray-500">{debouncedSearch ? 'No clubs match your search' : 'No nutrition centres registered yet'}</p>
                      </div>
                    ) : (
                      centers.map((center) => (
                  <div
                    key={center.id}
                    onClick={() => viewCenterOnMap(center)}
                    className="bg-white rounded-2xl shadow-sm border border-gray-200 hover:shadow-md transition-all cursor-pointer"
                  >
                    {/* Info */}
                    <div className="px-4 pt-4 pb-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <h3 className="font-semibold text-gray-900 truncate text-[15px]">{center.center_name}</h3>
                          {center.center_code ? (
                            <p className="text-xs font-medium text-green-700 mt-0.5">{center.center_code}</p>
                          ) : null}
                          {cardAreaCity(center, resolvedPlaces) ? (
                            <p className="text-xs text-gray-500 mt-0.5">{cardAreaCity(center, resolvedPlaces)}</p>
                          ) : null}
                          {center.owner_user_id != null ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setProfileUserId(center.owner_user_id);
                              }}
                              className="text-xs text-gray-500 mt-0.5 text-left hover:underline"
                            >
                              {center.ownerName}
                            </button>
                          ) : (
                            <p className="text-xs text-gray-500 mt-0.5">{center.ownerName}</p>
                          )}
                          {center.owner_phone ? (
                            <p className="text-xs text-gray-500 mt-0.5">{center.owner_phone}</p>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {(center.todayAttendance || 0) > 0 ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setAttendeeModal({ isOpen: true, center });
                              }}
                              className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full border bg-green-100 text-green-700 border-green-200 active:bg-green-200 transition-colors"
                              aria-label={`View ${center.todayAttendance} attendees`}
                            >
                              {center.todayAttendance} attended
                            </button>
                          ) : (
                            <span className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full border bg-gray-50 text-gray-600 border-gray-300">
                              0 attended
                            </span>
                          )}
                          {teamFilter === 'self' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteModal({ isOpen: true, center });
                              }}
                              disabled={deletingCenterId === center.id}
                              className="p-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600 active:bg-red-100 disabled:opacity-50"
                              aria-label={`Delete ${center.center_name || 'club'}`}
                              title="Delete club"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Action pills — flex-wrap grid adapts to 2/3/4 buttons per row */}
                    <div
                      className="ios-action-grid px-3 xs:px-4 pb-4"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <TouchFeedbackButton
                        onClick={(e) => { e.stopPropagation(); openStreetView(center); }}
                        className="compact-touch !overflow-visible flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 px-2 sm:px-3 py-2 rounded-full border border-blue-300 bg-blue-50 active:bg-blue-100 transition-colors w-full"
                        ariaLabel="Street View"
                      >
                        <img src="/street-view-icon.png" alt="" className="h-4 w-4 sm:h-5 sm:w-5 object-contain flex-shrink-0" />
                        <span className="text-[10px] sm:text-xs font-semibold text-blue-700 text-center leading-tight px-0.5">Street View</span>
                      </TouchFeedbackButton>

                      {center.owner_phone && (
                        <>
                          <a
                            href={telHref(center.owner_phone) || `tel:${center.owner_phone}`}
                            onClick={(e) => e.stopPropagation()}
                            className="compact-touch flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 px-2 sm:px-3 py-2 rounded-full border border-green-300 bg-green-50 active:bg-green-100 transition-colors w-full"
                            aria-label="Call"
                          >
                            <Phone className="h-4 w-4 sm:h-5 sm:w-5 text-green-700 flex-shrink-0" />
                            <span className="text-[10px] sm:text-xs font-semibold text-green-700 text-center leading-tight px-0.5">Call</span>
                          </a>
                          <TouchFeedbackButton
                            onClick={(e) => { e.stopPropagation(); openWhatsApp(center.owner_phone); }}
                            className="compact-touch !overflow-visible flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 px-2 sm:px-3 py-2 rounded-full border active:opacity-80 transition-colors w-full"
                            style={{ backgroundColor: '#e7faf0', borderColor: '#25D366' }}
                            ariaLabel="WhatsApp"
                          >
                            <MessageCircle className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" style={{ color: '#128C7E' }} />
                            <span className="text-[10px] sm:text-xs font-semibold text-center leading-tight px-0.5" style={{ color: '#128C7E' }}>WhatsApp</span>
                          </TouchFeedbackButton>
                        </>
                      )}

                      {onEditCenter && teamFilter === 'self' && currentUserId && Number(center.owner_user_id) === Number(currentUserId) && (
                        <TouchFeedbackButton
                          onClick={(e) => { e.stopPropagation(); onEditCenter(center); }}
                          className="compact-touch !overflow-visible flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 px-2 sm:px-3 py-2 rounded-full border border-orange-300 bg-orange-50 active:bg-orange-100 transition-colors w-full"
                          ariaLabel="Edit centre"
                        >
                          <Pencil className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-orange-600 flex-shrink-0" />
                          <span className="text-[10px] sm:text-xs font-semibold text-orange-700 text-center leading-tight px-0.5">Edit</span>
                        </TouchFeedbackButton>
                      )}
                    </div>
                  </div>
                      ))
                    )}
                    {loadingMore && (
                      <div className="bg-white rounded-2xl border border-gray-200 p-4 animate-pulse h-20" />
                    )}
                    <div ref={listSentinelRef} className="h-6" aria-hidden="true" />
                  </>
                );
              })()}
            </div>
          </>
        )}
      </div>

      {/* Floating Add Button — opens Register Nutrition Centre */}
      {onRegisterCenter && (
        <button
          onClick={onRegisterCenter}
          aria-label="Register new nutrition centre"
          style={{
            position: 'fixed',
            bottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))',
            right: '1rem',
            width: '3.5rem',
            height: '3.5rem',
            borderRadius: '50%',
            backgroundColor: 'var(--wv-ring-end)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
        >
          <Plus style={{ width: '1.75rem', height: '1.75rem', color: '#fff', strokeWidth: 2.5 }} />
        </button>
      )}

      {/* Street View Overlay */}
      {showStreetView && selectedCenter && (
        <div className="fixed inset-0 z-[60] bg-black">
          <div className="absolute top-0 left-0 right-0 z-10 bg-black bg-opacity-75 p-4 flex items-center justify-between">
            <div>
              <h2 className="text-white text-lg font-bold">{selectedCenter.center_name}</h2>
              <p className="text-white text-sm opacity-75">Street View - {selectedCenter.ownerName}</p>
            </div>
            <TouchFeedbackButton
              onClick={closeStreetView}
              className="p-2 bg-white bg-opacity-20 hover:bg-opacity-30 rounded-lg text-white"
              ariaLabel="Close Street View"
            >
              <X className="h-6 w-6" />
            </TouchFeedbackButton>
          </div>
          <div
            ref={panoramaRef}
            className="w-full h-full"
          />
        </div>
      )}

      {/* Attendee List Modal */}
      <AttendeeListModal
        isOpen={attendeeModal.isOpen}
        onClose={() => setAttendeeModal({ isOpen: false, center: null })}
        center={attendeeModal.center}
        allCenters={attendeeModal.center ? null : (pagination.attendedCenters || centers)}
        dateLabel={activeDateLabel}
        startDate={activeDateStart}
        endDate={activeDateEnd}
        apiBaseUrl={apiBaseUrl}
        timezoneIana={resolveDiaryTimezone(user)}
        userId={currentUserId}
      />
      <TeamMemberProfileModal
        isOpen={Boolean(profileUserId)}
        onClose={() => setProfileUserId(null)}
        memberUserId={profileUserId}
        apiBaseUrl={apiBaseUrl}
      />

      <CustomAlertModal
        isOpen={deleteModal.isOpen}
        onClose={() => setDeleteModal({ isOpen: false, center: null })}
        title="Delete Club"
        message={`Delete "${deleteModal.center?.center_name || 'this club'}"? This cannot be undone.`}
        type="warning"
        confirmText="Yes, Delete"
        cancelText="Cancel"
        onConfirm={confirmDeleteCenter}
        onCancel={() => setDeleteModal({ isOpen: false, center: null })}
      />
    </div>
  );
};

export default NutritionCentersMap;