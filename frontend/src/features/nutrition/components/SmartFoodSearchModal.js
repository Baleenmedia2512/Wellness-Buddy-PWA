// src/components/SmartFoodSearchModal.js
import React, { useState, useEffect, useRef, useCallback } from "react";
import { X, Search, Check, ShoppingCart, Minus, Plus /* , Mic */ } from "lucide-react";
import {
  dedupeSearchBuckets,
} from "../domain/nutritionFields";
import {
  applyFoodMeasure,
  availableMeasureUnits,
  defaultMeasureForItem,
  isPieceCountableFood,
  previewMeasureNutrition,
} from "../domain/foodMeasureUnits";
// Voice food logging disabled/hidden (food & target nutrition) — also keeps Play Store / App Store free of unused mic/speech usage.
// import { measureFromVoiceMatch } from "../domain/matchVoiceFoodCandidates";
import { isFlagEnabled } from "../../../config/featureFlags";
import FloatingMealTray from "./meal-builder/FloatingMealTray";
import MealBuilderSheet from "./meal-builder/MealBuilderSheet";
import MealBowlIcon from "./meal-builder/MealBowlIcon";
import CustomFoodEntryForm from "./meal-builder/CustomFoodEntryForm";
import FlyToMealAnimation from "./meal-builder/FlyToMealAnimation";
// import VoiceFoodReviewPanel from "./meal-builder/VoiceFoodReviewPanel";
// import VoiceFoodBubbles from "./meal-builder/VoiceFoodBubbles";
// Food language selector hidden for food and target nutrition logs:
// import FoodLanguageSettingsDropdown from "./meal-builder/FoodLanguageSettingsDropdown";
import { rectCenter, resolveFlyTargetPoint } from "./meal-builder/flyToMeal.geometry";
import {
  buildPlateSavePayload,
  computeMacroSummary,
  computeSelectedKcal,
} from "./meal-builder/mealSelection";
import { toSelectableItem } from "./meal-builder/useMealSelection";
import { fetchFoodSuggestions } from "../services/foodSuggestionsApi";
import { fetchDrySaladSuggestions } from "../services/drySaladSuggestionsApi";
import { createCustomFood } from "../services/nutritionKnowledge.api";
import { clearFoodSearchCache } from "../services/foodCorrection/correctionApi";
// import { resolveVoiceFoodMatches } from "../services/resolveVoiceFoodMatches";
// import useFoodVoiceInput from "../hooks/useFoodVoiceInput";
import { buildCustomMealItem, shouldOfferCustomFoodAdd } from "../domain/customFood";
import {
  filterSuggestionsAgainstSelected,
  filterRegularFoodSearchItems,
  drySaladUsualComboTitle,
  drySaladOftenTitle,
  drySaladSlotFromDeviceNow,
} from "../domain/foodSuggestionRank";
// import {
//   readStoredFoodUiLangId,
//   resolveFoodUiLang,
//   storeFoodUiLangId,
// } from "../domain/foodUiLang";
import {
  formatBilingualFoodName,
  resolveToCanonicalFoodName,
} from "../domain/foodTranslations";
import useViewerFoodLang from "../hooks/useViewerFoodLang";

/**
 * Time-slot usual combo stays on screen as suggestions.
 * false = do not drop it into the tray; the user taps what they want.
 * Set true to restore the previous auto-preselect.
 */
const AUTO_PRESELECT_USUAL_COMBO = false;

/** Session cache so Clear all / cancel cannot wipe the next Target Nutrition prefill. */
function usualComboCacheKey(userId, slot) {
  return `wv:dry-salad-usual-combo:v2:${String(userId || "")}:${String(slot || "any")}`;
}

function readUsualComboCache(userId, slot) {
  if (!userId || typeof sessionStorage === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(usualComboCacheKey(userId, slot));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUsualComboCache(userId, slot, items) {
  if (!userId || typeof sessionStorage === "undefined") return;
  try {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) {
      sessionStorage.removeItem(usualComboCacheKey(userId, slot));
      return;
    }
    sessionStorage.setItem(usualComboCacheKey(userId, slot), JSON.stringify(list));
  } catch {
    /* quota / private mode — ignore */
  }
}

/**
 * SmartFoodSearchModal
 * Master DB + history search, then manual macros. Micros preserved (ADR-0005).
 * With ff.meal-builder: full-screen Add Food + Your Meal tray + suggestions.
 */
const SmartFoodSearchModal = ({
  isOpen,
  onClose,
  onSave,
  mealType = "",
  apiBaseUrl,
  userId,
  timeLabel,
  altSwitchButtons,
  skipTypeSelect = false,
  headerTitle = "Regular food",
  headerSubtitle = "Type the food item below",
  initialQuery = "",
  catalogMode = false,
}) => {
  const mealBuilderEnabled = isFlagEnabled("ff.meal-builder");
  const customFoodEnabled = isFlagEnabled("ff.nutrition-knowledge");
  const [showTypeSelect, setShowTypeSelect] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [masterItems, setMasterItems] = useState([]);
  const [myItems, setMyItems] = useState([]);
  const [communityItems, setCommunityItems] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [customSaving, setCustomSaving] = useState(false);
  const [error, setError] = useState("");
  const [selectedItems, setSelectedItems] = useState([]);
  const [mealSheetOpen, setMealSheetOpen] = useState(false);
  const [addToast, setAddToast] = useState("");
  const [flyFlights, setFlyFlights] = useState([]);
  const [latestFoods, setLatestFoods] = useState([]);
  const [oftenWith, setOftenWith] = useState([]);
  const [usualCombo, setUsualCombo] = useState([]);
  const [drySaladSlot, setDrySaladSlot] = useState(null);
  // Voice input state disabled/hidden for food & target nutrition:
  // const [voiceTranscript, setVoiceTranscript] = useState("");
  // const [voiceEntries, setVoiceEntries] = useState([]);
  // const [voiceResolving, setVoiceResolving] = useState(false);
  // const [voiceReplacingId, setVoiceReplacingId] = useState(null);
  // const [voiceSessionActive, setVoiceSessionActive] = useState(false);
  // const [foodLangId, setFoodLangId] = useState(() => readStoredFoodUiLangId());
  const foodLangId = "en";
  // const voiceAbortRef = useRef(null);
  // const voiceReplacingIdRef = useRef(null);
  // const voiceProcessedNamesRef = useRef(new Set());
  // voiceReplacingIdRef.current = voiceReplacingId;
  // const foodUiLang = resolveFoodUiLang(foodLangId);
  const foodLangIdRef = useRef(foodLangId);
  foodLangIdRef.current = foodLangId;

  const [manualName, setManualName] = useState("");
  const [manualCalories, setManualCalories] = useState("");
  const [manualProtein, setManualProtein] = useState("");
  const [manualCarbs, setManualCarbs] = useState("");
  const [manualFat, setManualFat] = useState("");
  const [manualFiber, setManualFiber] = useState("");

  const searchTimerRef = useRef(null);
  const searchAbortRef = useRef(null);
  const searchSeqRef = useRef(0);
  const inputRef = useRef(null);
  const saveStartedRef = useRef(false);
  const wasOpenRef = useRef(false);
  const addToastTimerRef = useRef(null);
  const didPrefillRef = useRef(false);
  /** True after Clear all this visit — do not auto-reselect combo until next open. */
  const clearedSelectionRef = useRef(false);
  /** Last known usual combo — Clear all must not wipe this; next open can re-prefill. */
  const usualComboRef = useRef([]);
  const selectedItemsRef = useRef(selectedItems);
  selectedItemsRef.current = selectedItems;
  const mealHostRef = useRef(null);
  /** Bottom sticky “Your Meal · N items” tray — fly + scroll target. */
  const mealDropRef = useRef(null);
  const selectedMealListRef = useRef(null);
  const flySeqRef = useRef(0);

  const showAddToast = useCallback((msg) => {
    setAddToast(msg);
    if (addToastTimerRef.current) clearTimeout(addToastTimerRef.current);
    addToastTimerRef.current = setTimeout(() => setAddToast(""), 2800);
  }, []);

  /* Voice food logging disabled/hidden for food & target nutrition:
  const clearVoiceReview = useCallback(() => {
    if (voiceAbortRef.current) {
      voiceAbortRef.current.abort();
      voiceAbortRef.current = null;
    }
    setVoiceTranscript("");
    setVoiceEntries([]);
    setVoiceResolving(false);
    setVoiceReplacingId(null);
    setVoiceSessionActive(false);
    voiceProcessedNamesRef.current = new Set();
  }, []);

  const autoAddMatchedFood = useCallback((entry) => {
    if (!entry?.item) return;
    const foodName = String(entry.item.name || "").trim();
    if (!foodName) return;
    const key = foodName.toLowerCase();
    // Same spoken final repeating — update qty path, do not spam toast/dupes.
    const already = selectedItemsRef.current.some(
      (s) => String(s.name || "").toLowerCase() === key,
    );
    const measure = measureFromVoiceMatch(
      entry.item,
      { quantity: entry.quantity, measureHint: entry.measureHint },
      { defaultMeasureForItem, isPieceCountableFood, availableMeasureUnits },
    );
    const measured = applyFoodMeasure(entry.item, measure);
    const selectable = toSelectableItem(measured);
    setSelectedItems((prev) => {
      const without = prev.filter((s) => s.name !== entry.item.name);
      return [...without, selectable];
    });
    voiceProcessedNamesRef.current.add(key);
    setSearchQuery("");
    if (!already) {
      showAddToast(`Added ${foodName}`);
    }
  }, [showAddToast]);

  const applyVoicePickToSlot = useCallback((item) => {
    const slotId = voiceReplacingIdRef.current;
    if (!slotId || !item) return false;
    const spoken = voiceEntries.find((entry) => entry.id === slotId);
    const nextEntry = {
      id: slotId,
      spokenName: spoken?.spokenName || item.name,
      quantity: spoken?.quantity ?? null,
      measureHint: spoken?.measureHint ?? null,
      status: "matched",
      item,
      candidates: [item],
      added: true,
      error: undefined,
    };
    setVoiceEntries((prev) =>
      prev.map((entry) => (entry.id === slotId ? nextEntry : entry)),
    );
    setVoiceReplacingId(null);
    autoAddMatchedFood(nextEntry);
    return true;
  }, [showAddToast, voiceEntries, autoAddMatchedFood]);

  const mergeVoiceEntries = useCallback((prev, incoming) => {
    const byKey = new Map();
    for (const entry of prev || []) {
      const key = String(entry.spokenName || entry.id || "").toLowerCase();
      if (key) byKey.set(key, entry);
    }
    for (const entry of incoming || []) {
      const key = String(entry.spokenName || entry.id || "").toLowerCase();
      if (!key) continue;
      byKey.set(key, entry);
    }
    return Array.from(byKey.values());
  }, []);

  const handleVoiceResult = useCallback(async ({ items, transcript }) => {
    // Only the current phrase goes to the search box — never the whole session.
    const segment = String(transcript || "").trim();
    const heard = segment;
    setSearchQuery(heard);
    setVoiceTranscript(heard);
    setVoiceReplacingId(null);

    if (!Array.isArray(items) || items.length === 0) {
      setVoiceResolving(false);
      // Speech was heard but contained no food words (e.g. "ok", "please").
      // Say so visibly instead of silently doing nothing.
      if (heard) {
        showAddToast(`Heard “${heard}” — no food name yet, try again`);
      }
      return;
    }

    if (!apiBaseUrl || (!catalogMode && !userId)) {
      setVoiceEntries((prev) => mergeVoiceEntries(prev, items.map((spoken, index) => ({
        id: `voice-local-${Date.now()}-${index}`,
        spokenName: spoken.name,
        quantity: spoken.quantity ?? null,
        measureHint: spoken.measureHint ?? null,
        status: "error",
        item: null,
        candidates: [],
        error: "Search unavailable",
      }))));
      setVoiceResolving(false);
      return;
    }

    const batchId = Date.now();
    const placeholders = items.map((spoken, index) => ({
      id: `voice-pending-${batchId}-${index}`,
      spokenName: spoken.name,
      displayName: spoken.name,
      quantity: spoken.quantity ?? null,
      measureHint: spoken.measureHint ?? null,
      status: "matching",
      item: null,
      candidates: [],
      added: false,
    }));
    const placeholderIds = new Set(placeholders.map((p) => p.id));
    // Show every spoken item immediately as a chip before DB lookup completes.
    setVoiceEntries((prev) => mergeVoiceEntries(prev, placeholders));

    const controller = new AbortController();
    voiceAbortRef.current = controller;
    setVoiceResolving(true);
    try {
      const resolved = await resolveVoiceFoodMatches({
        items,
        transcript: segment,
        userId,
        apiBaseUrl,
        catalogMode,
        langId: foodLangIdRef.current,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const nextRows = [];
      for (const entry of resolved) {
        if (entry.status === "matched" && entry.item) {
          const added = { ...entry, added: true };
          autoAddMatchedFood(added);
          // Matched foods live in selectedItems / bubbles — drop from pending panel.
        } else {
          nextRows.push({ ...entry, added: false });
        }
      }
      // Tell the user about every spoken food that did not auto-select.
      const missed = nextRows.filter((r) => r.status === "unmatched" || r.status === "error");
      if (missed.length > 0) {
        const first = missed[0];
        showAddToast(
          first.status === "error"
            ? `Search failed for “${first.spokenName}” — try again`
            : `“${first.spokenName}” not in the food database — search manually`,
        );
      }
      setVoiceEntries((prev) => {
        const kept = (prev || []).filter(
          (e) => !placeholderIds.has(e.id) && e.status !== "matched" && !e.added,
        );
        return mergeVoiceEntries(kept, nextRows);
      });
    } catch (err) {
      if (err?.name === "AbortError") return;
      showAddToast("Search failed — check connection and try again");
      setVoiceEntries((prev) => {
        const kept = (prev || []).filter((e) => !placeholderIds.has(e.id));
        return mergeVoiceEntries(kept, items.map((spoken, index) => ({
          id: `voice-err-${Date.now()}-${index}`,
          spokenName: spoken.name,
          quantity: spoken.quantity ?? null,
          measureHint: spoken.measureHint ?? null,
          status: "error",
          item: null,
          candidates: [],
          error: err?.message || "Could not match foods",
        })));
      });
    } finally {
      if (!controller.signal.aborted) setVoiceResolving(false);
    }
  }, [apiBaseUrl, catalogMode, userId, autoAddMatchedFood, mergeVoiceEntries]);

  const {
    supported: voiceSupported,
    listening: voiceListening,
    status: voiceStatus,
    setStatus: setVoiceStatus,
    start: startVoice,
    stop: stopVoice,
    cancel: cancelVoice,
  } = useFoodVoiceInput({
    lang: foodUiLang.bcp47,
    onResult: handleVoiceResult,
    onInterim: (text) => {
      if (text) {
        setSearchQuery(text);
        setVoiceTranscript(text);
      }
    },
    onUnsupported: () => {
      showAddToast("Voice not available — type to search");
    },
    onError: (_code, message) => {
      showAddToast(message || "Voice failed — type to search");
      setVoiceSessionActive(false);
    },
  });
  */

  /* Language settings hidden for food and target nutrition logs:
  const handleFoodLangChange = useCallback((next) => {
    const lang = resolveFoodUiLang(next?.id || next);
    setFoodLangId(lang.id);
    storeFoodUiLangId(lang.id);
    showAddToast(`Language: ${lang.nativeName}`);
  }, [showAddToast]);
  */

  /* Voice handlers disabled/hidden:
  const handleVoiceMicClick = useCallback(() => {
    if (!voiceSupported) {
      showAddToast("Voice not available in this browser");
      return;
    }
    // While listening: stop recognition only — keep heard text, chips, and Your Meal.
    if (voiceListening) {
      cancelVoice();
      setVoiceResolving(false);
      showAddToast("Voice stopped");
      return;
    }
    // Start or resume continuous listening; keep bubble tray open.
    setVoiceSessionActive(true);
    voiceProcessedNamesRef.current = new Set(
      selectedItemsRef.current.map((s) => String(s.name || "").toLowerCase()).filter(Boolean),
    );
    setVoiceStatus(`Listening (${foodUiLang.nativeName})… keep speaking, tap mic to stop`);
    startVoice();
  }, [
    voiceSupported,
    voiceListening,
    foodUiLang.nativeName,
    cancelVoice,
    startVoice,
    setVoiceStatus,
    showAddToast,
  ]);

  const handleVoiceConfirm = useCallback(() => {
    const ready = voiceEntries.filter(
      (entry) => entry.status === "matched" && entry.item && !entry.added,
    );
    ready.forEach((entry) => autoAddMatchedFood(entry));
    // Keep listening; clear only the review rows that are done.
    setVoiceEntries((prev) =>
      prev.filter((entry) => entry.status === "ambiguous" || entry.status === "unmatched" || entry.status === "error"),
    );
    if (ready.length > 0) {
      showAddToast(`Selected ${ready.map((e) => e.item.name).join(", ")}`);
    }
  }, [voiceEntries, autoAddMatchedFood, showAddToast]);
  */

  // Adding a food no longer auto-scrolls the page — the user stays where they are.
  const spawnFlyToMeal = useCallback((sourceEl, foodName) => {
    if (!sourceEl || typeof sourceEl.getBoundingClientRect !== "function") return;
    if (typeof window !== "undefined"
      && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      return;
    }
    const from = rectCenter(sourceEl.getBoundingClientRect());
    if (!from) return;
    // Wait a frame so the bottom tray exists, then fly down into it.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const to = resolveFlyTargetPoint(mealDropRef.current, mealHostRef.current);
        flySeqRef.current += 1;
        const id = `fly-${flySeqRef.current}`;
        setFlyFlights((prev) => [...prev, { id, name: foodName, from, to }]);
      });
    });
  }, []);

  const handleFlyDone = useCallback((id) => {
    setFlyFlights((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const resetManualForm = () => {
    setManualName("");
    setManualCalories("");
    setManualProtein("");
    setManualCarbs("");
    setManualFat("");
    setManualFiber("");
  };

  /** Clear tray picks for this visit only — never touches usual combo / history. */
  const clearMealSelection = useCallback(() => {
    clearedSelectionRef.current = true;
    setSelectedItems([]);
    setMealSheetOpen(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return undefined;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    const q = typeof initialQuery === "string" ? initialQuery : "";

    setShowTypeSelect(!skipTypeSelect);
    setSearchQuery(q);
    setMasterItems([]);
    setMyItems([]);
    setCommunityItems([]);
    setShowManualForm(false);
    setCustomSaving(false);
    setMealSheetOpen(false);
    setLatestFoods([]);
    setOftenWith([]);
    setAddToast("");
    setError("");
    // clearVoiceReview();
    // stopVoice();
    resetManualForm();
    saveStartedRef.current = false;

    // New visit: clear tray only. Keep usualCombo so Clear all / cancel cannot
    // erase the remembered combo before the next suggestions fetch returns.
    if (justOpened) {
      clearedSelectionRef.current = false;
      didPrefillRef.current = false;
      setSelectedItems([]);
      const slot = catalogMode ? drySaladSlotFromDeviceNow() : null;
      const cachedCombo = catalogMode
        ? (usualComboRef.current.length > 0
          ? usualComboRef.current
          : readUsualComboCache(userId, slot))
        : [];
      if (cachedCombo.length > 0) {
        usualComboRef.current = cachedCombo;
        setUsualCombo(cachedCombo);
        if (slot) setDrySaladSlot(slot);
        if (AUTO_PRESELECT_USUAL_COMBO) {
          didPrefillRef.current = true;
          setSelectedItems(cachedCombo.map((item) => toSelectableItem(item)));
        }
      }
    }

    if (q.trim().length >= 1 || catalogMode) {
      setIsSearching(true);
      const timer = setTimeout(() => performSearch(q.trim()), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, skipTypeSelect, initialQuery, catalogMode]);

  useEffect(() => () => {
    if (addToastTimerRef.current) clearTimeout(addToastTimerRef.current);
  }, []);

  // Latest + Often added with (personal-first server ranking)
  useEffect(() => {
    if (!isOpen || !mealBuilderEnabled || catalogMode || !apiBaseUrl || !userId) return undefined;
    if (showTypeSelect && !skipTypeSelect) return undefined;

    const controller = new AbortController();
    const anchor = selectedItems.length
      ? selectedItems[selectedItems.length - 1].name
      : "";
    const exclude = selectedItems.map((s) => s.name);

    fetchFoodSuggestions({
      apiBaseUrl,
      userId,
      anchor,
      exclude,
      limit: 8,
      signal: controller.signal,
    })
      .then((data) => {
        setLatestFoods(filterRegularFoodSearchItems(data.latest || []));
        setOftenWith(filterRegularFoodSearchItems(data.oftenWith || []));
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        /* network — leave prior suggestions */
      });

    return () => controller.abort();
  }, [
    isOpen,
    mealBuilderEnabled,
    catalogMode,
    apiBaseUrl,
    userId,
    selectedItems,
    showTypeSelect,
    skipTypeSelect,
  ]);

  // Dry salad: usual combo for this time of day, listed for the user to add.
  // Auto-preselect is off (AUTO_PRESELECT_USUAL_COMBO) so the tray starts empty.
  useEffect(() => {
    if (!isOpen || !catalogMode || !apiBaseUrl || !userId) return undefined;
    if (showTypeSelect && !skipTypeSelect) return undefined;

    const controller = new AbortController();
    fetchDrySaladSuggestions({
      apiBaseUrl,
      userId,
      slot: drySaladSlotFromDeviceNow(),
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        const selected = data.selected || [];
        const extras = data.suggestions || [];
        const slot = data.slot || null;
        setDrySaladSlot(slot);
        usualComboRef.current = selected;
        setUsualCombo(selected);
        setOftenWith(extras);
        writeUsualComboCache(userId, slot || drySaladSlotFromDeviceNow(), selected);
        // Prefill every open unless user hit Clear all this visit (local only).
        if (AUTO_PRESELECT_USUAL_COMBO && !clearedSelectionRef.current) {
          didPrefillRef.current = true;
          setSelectedItems(selected.map((item) => toSelectableItem(item)));
        }
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        /* network — keep cached usualComboRef / usualCombo */
      });

    return () => controller.abort();
  }, [
    isOpen,
    catalogMode,
    apiBaseUrl,
    userId,
    showTypeSelect,
    skipTypeSelect,
  ]);

  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!catalogMode && (!searchQuery.trim() || searchQuery.trim().length < 1)) {
      if (searchAbortRef.current) searchAbortRef.current.abort();
      setMasterItems([]);
      setMyItems([]);
      setCommunityItems([]);
      setIsSearching(false);
      return undefined;
    }
    const delay = searchQuery.trim().length === 1 ? 280 : 220;
    searchTimerRef.current = setTimeout(() => {
      performSearch(searchQuery.trim());
    }, delay);
    return () => clearTimeout(searchTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, catalogMode]);

  const localizeFoodItem = useCallback((item) => {
    if (!item) return item;
    const displayName = formatBilingualFoodName(item, foodLangIdRef.current);
    return {
      ...item,
      // Keep English `name` for logging/nutrition; localize label only.
      displayName,
    };
  }, []);

  const performSearch = async (query) => {
    if (!apiBaseUrl) return;
    if (!catalogMode && !userId) return;
    if (searchAbortRef.current) searchAbortRef.current.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    try {
      // Multilingual typed input → English canonical query for the existing DB.
      const resolved = resolveToCanonicalFoodName(query);
      const searchQuery = resolved.matchedTranslation ? resolved.searchQuery : query;
      const searchUrl = catalogMode
        ? `${apiBaseUrl}/api/dry-salad/search?query=${encodeURIComponent(searchQuery)}`
        : `${apiBaseUrl}/api/food-corrections/search?userId=${encodeURIComponent(userId)}&query=${encodeURIComponent(searchQuery)}`;
      const res = await fetch(searchUrl, { signal: controller.signal });
      const data = await res.json();
      if (seq !== searchSeqRef.current) return;
      if (data.success) {
        const buckets = dedupeSearchBuckets({
          masterItems: data.masterItems || [],
          myItems: data.myItems || [],
          communityItems: data.communityItems || [],
        }, searchQuery);
        const filterItems = catalogMode ? (items) => items : filterRegularFoodSearchItems;
        setMasterItems(filterItems(buckets.masterItems).map(localizeFoodItem));
        setMyItems(filterItems(buckets.myItems).map(localizeFoodItem));
        setCommunityItems(filterItems(buckets.communityItems).map(localizeFoodItem));
      } else {
        setMasterItems([]);
        setMyItems([]);
        setCommunityItems([]);
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      if (seq !== searchSeqRef.current) return;
      setMasterItems([]);
      setMyItems([]);
      setCommunityItems([]);
    } finally {
      if (seq === searchSeqRef.current) setIsSearching(false);
    }
  };

  const handleRemoveItem = useCallback((item) => {
    const prev = selectedItemsRef.current;
    const next = prev.filter((s) => s.name !== item.name);
    setSelectedItems(next);
    if (next.length === 0) setMealSheetOpen(false);
  }, []);

  /** Legacy toggle (flag OFF): add/remove without measure UI. */
  const handleToggleItem = (item, event) => {
    // if (applyVoicePickToSlot(item)) return;
    const prev = selectedItemsRef.current;
    const exists = prev.some((s) => s.name === item.name);
    if (exists) {
      handleRemoveItem(item);
      return;
    }
    setSelectedItems([...prev, toSelectableItem(item)]);
    spawnFlyToMeal(event?.currentTarget, item.name);
    showAddToast(`Added ${item.name}`);
  };

  /** Meal builder: add (or replace) with chosen g / ml / pcs quantity. */
  const handleAddWithMeasure = useCallback((item, measure, event) => {
    // if (applyVoicePickToSlot(item)) return;
    const measured = applyFoodMeasure(item, measure);
    const selectable = toSelectableItem(measured);
    const prev = selectedItemsRef.current;
    const without = prev.filter((s) => s.name !== item.name);
    setSelectedItems([...without, selectable]);
    spawnFlyToMeal(event?.currentTarget, item.name);
    const unit = String(measure?.unit || selectable.measureUnit || "g");
    const qty = measure?.quantity ?? selectable.servings ?? 1;
    showAddToast(
      unit === "pcs"
        ? `Added ${qty} ${item.name}`
        : `Added ${qty}${unit} ${item.name}`,
    );
  }, [showAddToast, spawnFlyToMeal]);

  const handleQuantityChange = (name, rawValue) => {
    const qty = parseFloat(rawValue);
    // Half-serving steps (0.5, 1, 1.5, …); min 0.5
    const snapped = Number.isNaN(qty) || qty < 0.5
      ? 0.5
      : Math.round(qty * 2) / 2;
    setSelectedItems((prev) =>
      prev.map((s) => (s.name === name ? { ...s, servings: snapped } : s)),
    );
  };

  const handleCustomFoodConfirm = async ({ name, unit, quantity, servingSize }) => {
    if (!apiBaseUrl || customSaving) return;
    setCustomSaving(true);
    setError("");
    try {
      // API `servingSize` = reference amount in g/ml (one serving). UI servings always 1.
      const data = await createCustomFood({
        name,
        unit,
        servingSize: quantity,
        userId,
        apiBaseUrl,
      });
      clearFoodSearchCache();
      const mealItem = buildCustomMealItem(
        { ...(data?.item || {}), profileId: data?.profileId ?? data?.item?.profileId },
        { name, unit, quantity, servingSize: servingSize > 0 ? servingSize : 1 },
      );
      const prev = selectedItemsRef.current;
      const exists = prev.some(
        (s) => String(s.name || "").trim().toLowerCase() === name.toLowerCase(),
      );
      if (!exists) {
        setSelectedItems([...prev, toSelectableItem(mealItem)]);
        spawnFlyToMeal(inputRef.current, name);
      }
      showAddToast(`Added ${name} — search again to add more`);
      setSearchQuery("");
      setMasterItems([]);
      setMyItems([]);
      setCommunityItems([]);
      // Stay on Add Food; focus search for the next item.
      requestAnimationFrame(() => {
        inputRef.current?.focus?.();
      });
    } catch (err) {
      setError(err?.message || "Could not add custom food");
    } finally {
      setCustomSaving(false);
    }
  };

  const submitSave = (payload) => {
    if (saveStartedRef.current) return;
    saveStartedRef.current = true;
    setError("");
    Promise.resolve(onSave?.(payload)).catch((err) => {
      saveStartedRef.current = false;
      setError(err?.message || "Failed to save");
    });
  };

  const handleAddSelected = () => {
    if (selectedItems.length === 0) return;
    setMealSheetOpen(false);
    const payload = buildPlateSavePayload(selectedItems);
    submitSave(catalogMode
      ? { ...payload, mealKind: "dry-salad", intakeSlot: drySaladSlotFromDeviceNow() }
      : payload);
  };

  const handleManualSave = () => {
    setError("");
    if (!manualName.trim()) {
      setError("Please enter a food name");
      return;
    }
    const calories = parseFloat(manualCalories);
    if (!manualCalories || Number.isNaN(calories) || calories < 0) {
      setError("Please enter valid calories");
      return;
    }
    submitSave({
      foodName: manualName.trim(),
      calories: Math.round(calories),
      protein: Math.round(parseFloat(manualProtein) || 0),
      carbs: Math.round(parseFloat(manualCarbs) || 0),
      fat: Math.round(parseFloat(manualFat) || 0),
      fiber: Math.round(parseFloat(manualFiber) || 0),
      portion: "1 serving",
    });
  };

  const handleClose = () => {
    setShowTypeSelect(true);
    setSearchQuery("");
    setMasterItems([]);
    setMyItems([]);
    setCommunityItems([]);
    setShowManualForm(false);
    setSelectedItems([]);
    setError("");
    // clearVoiceReview();
    // stopVoice();
    resetManualForm();
    onClose();
  };

  const handleBackFromFoodEntry = () => {
    if (skipTypeSelect) {
      handleClose();
      return;
    }
    setShowTypeSelect(true);
    setSearchQuery("");
    setShowManualForm(false);
    setError("");
  };

  if (!isOpen) return null;

  const hasSelected = selectedItems.length > 0;
  const selectedTotal = computeSelectedKcal(selectedItems);
  const macroSummary = computeMacroSummary(selectedItems);
  const showFoodEntry = skipTypeSelect || !showTypeSelect;
  const useFullScreen = mealBuilderEnabled && showFoodEntry;
  const hasTypedQuery = searchQuery.trim().length >= 1;
  const searching = hasTypedQuery;
  const showCatalogResults = catalogMode || hasTypedQuery;
  // Keep Latest visible after a pick — selected row moves to “Your meal”, others stay.
  const suggestionRows = filterSuggestionsAgainstSelected(latestFoods, selectedItems);
  const oftenRows = filterSuggestionsAgainstSelected(oftenWith, selectedItems);
  const drySaladOftenRows = filterSuggestionsAgainstSelected(oftenWith, selectedItems);
  // Selected items move to “Your meal” only — never duplicate in search / library lists.
  const usualComboRows = filterSuggestionsAgainstSelected(usualCombo, selectedItems);
  const catalogRows = filterSuggestionsAgainstSelected(masterItems, selectedItems);
  const myHistoryRows = filterSuggestionsAgainstSelected(myItems, selectedItems);
  const communityRows = filterSuggestionsAgainstSelected(communityItems, selectedItems);
  const hasMyItems = myHistoryRows.length > 0;
  const hasCommunityItems = communityRows.length > 0;
  const showDrySaladSuggestions = catalogMode && !hasTypedQuery && !showManualForm;
  const showRegularSuggestions = !catalogMode
    && !showManualForm
    && !searching
    && suggestionRows.length > 0;
  const showOftenWithSuggestions = !catalogMode
    && !showManualForm
    && !searching
    && hasSelected
    && oftenRows.length > 0;
  const noSearchHits = !isSearching
    && catalogRows.length === 0
    && !hasMyItems
    && !hasCommunityItems;
  // Show Add even when partial hits exist (e.g. "dates" for "dates shake").
  // Hide only when an exact name match is already in the results.
  const showAddCustomOption = customFoodEnabled
    && !catalogMode
    && !showManualForm
    && hasTypedQuery
    && shouldOfferCustomFoodAdd({
      query: searchQuery,
      results: [...catalogRows, ...myHistoryRows, ...communityRows],
      isSearching,
    });

  /* Voice UI disabled/hidden for food & target nutrition:
  const pendingVoiceEntries = voiceEntries.filter(
    (e) => e.status === "ambiguous" || e.status === "unmatched" || e.status === "error",
  );
  const bubblePendingEntries = voiceEntries.filter(
    (e) => e.status === "matching" || e.status === "ambiguous" || e.status === "unmatched" || e.status === "error",
  );
  // Bubbles mirror selectedItems + pending/matching spoken chips.
  const showVoiceBubbles = voiceListening
    || voiceResolving
    || bubblePendingEntries.length > 0
    || (voiceSessionActive && selectedItems.length > 0);
  */

  // Keep search on the same page while the inline custom-food panel is open.
  const searchBar = !showManualForm && (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={catalogMode ? "Search target nutrition…" : "Search for food..."}
          className="w-full pl-9 pr-10 py-3 border-2 border-gray-200 focus:border-green-500 rounded-xl outline-none text-sm bg-white transition-colors"
          style={{ fontSize: "16px" }}
          aria-label="Search for food"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {isSearching && (
            <div className="p-1.5">
              <svg className="animate-spin w-4 h-4 text-green-500" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            </div>
          )}
          {searchQuery.length > 0 && !isSearching && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="p-1.5 text-gray-400 hover:text-gray-600"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          {/* Voice mic button disabled/hidden for food & target nutrition:
          <button
            type="button"
            onClick={handleVoiceMicClick}
            className={`p-1.5 rounded-full transition-colors ${
              voiceListening
                ? "bg-red-100 text-red-600 animate-pulse"
                : voiceSupported
                  ? "text-green-700 hover:bg-green-50"
                  : "text-gray-300"
            }`}
            aria-label={
              voiceListening
                ? "Stop voice input"
                : `Add food by voice (${foodUiLang.nativeName})`
            }
            aria-pressed={voiceListening}
            title={
              voiceSupported
                ? (voiceListening
                  ? "Tap again to stop"
                  : `Voice food entry · ${foodUiLang.nativeName}`)
                : "Voice not supported"
            }
          >
            <Mic className="w-4 h-4" />
          </button>
          */}
        </div>
      </div>
      {/* Voice listening/transcript/bubbles UI disabled/hidden:
      {voiceListening && (
        <p className="text-xs px-1 text-red-600 font-medium" role="status" aria-live="polite">
          {voiceStatus || `Listening (${foodUiLang.nativeName})… keep speaking, tap mic to stop`}
        </p>
      )}
      {voiceTranscript && (
        <p className="text-[11px] px-1 text-gray-500 truncate">
          Heard: “{voiceTranscript}”
        </p>
      )}
      {showVoiceBubbles && (
        <VoiceFoodBubbles
          items={selectedItems}
          pending={bubblePendingEntries}
          listening={voiceListening}
          resolving={voiceResolving}
          langId={foodLangId}
          onRemovePending={(id) => {
            setVoiceEntries((prev) => prev.filter((entry) => entry.id !== id));
            if (voiceReplacingId === id) setVoiceReplacingId(null);
          }}
          onRemove={(item) => {
            handleRemoveItem(item);
            const key = String(item?.name || "").toLowerCase();
            if (key) voiceProcessedNamesRef.current.delete(key);
          }}
        />
      )}
      */}
    </div>
  );

  // Needs-match panel disabled/hidden along with voice food logging.
  /*
  const voicePendingPanel = pendingVoiceEntries.length > 0 ? (
    <VoiceFoodReviewPanel
      transcript={voiceTranscript}
      entries={pendingVoiceEntries}
      resolving={voiceResolving}
      listening={voiceListening}
      replacingId={voiceReplacingId}
      onRemove={(id) => {
        setVoiceEntries((prev) => prev.filter((entry) => entry.id !== id));
        if (voiceReplacingId === id) setVoiceReplacingId(null);
      }}
      onSelectCandidate={(id, item) => {
        const spoken = voiceEntries.find((entry) => entry.id === id);
        const nextEntry = {
          id,
          spokenName: spoken?.spokenName || item.name,
          quantity: spoken?.quantity ?? null,
          measureHint: spoken?.measureHint ?? null,
          status: "matched",
          item,
          candidates: spoken?.candidates || [item],
          added: true,
          error: undefined,
        };
        setVoiceEntries((prev) => prev.filter((entry) => entry.id !== id));
        setVoiceReplacingId(null);
        autoAddMatchedFood(nextEntry);
      }}
      onSearchReplace={(id, spokenName) => {
        setVoiceReplacingId(id);
        setSearchQuery(spokenName || "");
        requestAnimationFrame(() => inputRef.current?.focus?.());
        showAddToast("Pick a food from search results");
      }}
      onConfirm={handleVoiceConfirm}
      onCancel={() => {
        setVoiceEntries([]);
        setVoiceReplacingId(null);
        setVoiceTranscript("");
      }}
    />
  ) : null;
  */

  const renderFoodRows = (items, keyPrefix, mealBuilder) =>
    items.map((item) => (
      <FoodItemRow
        key={`${keyPrefix}-${item.name}`}
        item={item}
        selected={selectedItems.some((s) => s.name === item.name)}
        onToggle={handleToggleItem}
        onAddWithMeasure={handleAddWithMeasure}
        onRemove={handleRemoveItem}
        mealBuilder={mealBuilder}
        targetNutrition={catalogMode}
      />
    ));

  // When typing a name, pin search hits under the search bar (above selected/combo).
  // Custom food expands inline here — no separate page.
  const renderCatalogResults = (mealBuilder) =>
    !showManualForm && showCatalogResults ? (
      <div className="space-y-4">
        {showAddCustomOption && (
          <CustomFoodEntryForm
            foodName={searchQuery.trim()}
            saving={customSaving}
            onConfirm={handleCustomFoodConfirm}
          />
        )}
        {catalogRows.length > 0 && (
          <div>
            <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5 px-1">
              {catalogMode ? "Target Nutrition catalog" : "Nutrition library"}
            </p>
            <div className="space-y-1.5">
              {renderFoodRows(catalogRows, "master", mealBuilder)}
            </div>
          </div>
        )}
        {!catalogMode && hasMyItems && (
          <div>
            <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5 px-1">My History</p>
            <div className="space-y-1.5">{renderFoodRows(myHistoryRows, "my", mealBuilder)}</div>
          </div>
        )}
        {!catalogMode && hasCommunityItems && (
          <div>
            <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5 px-1">Community</p>
            <div className="space-y-1.5">{renderFoodRows(communityRows, "community", mealBuilder)}</div>
          </div>
        )}
        {noSearchHits
          && !showAddCustomOption
          && (hasTypedQuery || !usualCombo.length) && (
            <p className="text-sm text-gray-400 text-center py-4">
              No food found — try a different name
            </p>
          )}
      </div>
    ) : null;

  // ── Full-screen Meal Builder ──────────────────────────────────────────────
  if (useFullScreen) {
    return (
      <div
        ref={mealHostRef}
        className="fixed inset-0 z-50 bg-white flex flex-col"
        style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center gap-2 px-4 pt-3 pb-2 border-b border-gray-100 flex-shrink-0">
          <button
            type="button"
            onClick={handleBackFromFoodEntry}
            className="p-1.5 rounded-xl hover:bg-gray-100"
            aria-label="Back"
          >
            <svg className="w-5 h-5 text-gray-700" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="flex-1 text-center text-base font-bold text-gray-900">
            {catalogMode ? (headerTitle || "Target Nutrition") : "Add Food"}
          </h1>
            <div className="w-10 flex justify-end" aria-hidden="true">
              {/* <FoodLanguageSettingsDropdown
              langId={foodLangId}
              onChange={handleFoodLangChange}
            /> */}
            </div>
          </div>

          {/* Search + compact voice chips stay pinned (chips scroll sideways, not down). */}
          {!showManualForm && (
            <div className="flex-shrink-0 px-4 pt-3 pb-2 border-b border-gray-100 bg-white z-10">
              {searchBar}
              {addToast && (
                <p className="text-[11px] text-green-700 font-medium px-1 pt-2" role="status">
                  {addToast}
                </p>
              )}
            </div>
          )}

          <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-3 ${hasSelected ? "pb-40" : ""}`}>
            {/* {voicePendingPanel} */}

            {/* Search / library first so typing stays near the search bar. */}
            {hasTypedQuery && renderCatalogResults(true)}

            {showRegularSuggestions && (
              <div>
                <div className="flex items-center justify-between mb-2 px-0.5">
                  <p className="text-sm font-bold text-gray-900">Latest</p>
                </div>
                <div className="space-y-1.5">
                  {renderFoodRows(suggestionRows, "latest", true)}
                </div>
              </div>
            )}

            {showOftenWithSuggestions && (
              <div>
                <div className="flex items-center justify-between mb-2 px-0.5">
                  <p className="text-sm font-bold text-gray-900">Often added with</p>
                </div>
                <div className="space-y-1.5">
                  {renderFoodRows(oftenRows, "often", true)}
                </div>
              </div>
            )}

            {showDrySaladSuggestions && usualComboRows.length > 0 && !hasSelected && (
              <div>
                <p className="text-sm font-bold text-gray-900 mb-2 px-0.5">
                  {drySaladUsualComboTitle(drySaladSlot)}
                </p>
                <div className="space-y-1.5">
                  {renderFoodRows(usualComboRows, "usual", true)}
                </div>
              </div>
            )}

            {showDrySaladSuggestions && usualComboRows.length > 0 && hasSelected && (
              <div>
                <p className="text-sm font-bold text-gray-900 mb-2 px-0.5">
                  Add from usual combo
                </p>
                <div className="space-y-1.5">
                  {renderFoodRows(usualComboRows, "usual", true)}
                </div>
              </div>
            )}

            {showDrySaladSuggestions && drySaladOftenRows.length > 0 && (
              <div>
                <p className="text-sm font-bold text-gray-900 mb-2 px-0.5">
                  {drySaladOftenTitle(drySaladSlot)}
                </p>
                <div className="space-y-1.5">
                  {renderFoodRows(drySaladOftenRows, "often-slot", true)}
                </div>
              </div>
            )}

            {!hasTypedQuery && renderCatalogResults(true)}

            {!showManualForm && !searching && !catalogMode && suggestionRows.length === 0 && !hasSelected && (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <div className="w-14 h-14 rounded-2xl bg-green-50 flex items-center justify-center mb-3">
                  <MealBowlIcon size={36} />
                </div>
                <p className="text-sm font-medium text-gray-600">Build your meal</p>
                <p className="text-xs text-gray-400 mt-1">Search or tap + to build your meal</p>
              </div>
            )}

            {/* Selected meal below search results — closer to Save tray. */}
            {hasSelected && !showManualForm && (
              <div>
                <p className="text-[11px] text-green-700 font-medium px-0.5 mb-2">
                  Your picks — edit quantity, then save
                </p>
                <p className="text-sm font-bold text-gray-900 mb-2 px-0.5">
                  Your meal
                </p>
                <div
                  ref={selectedMealListRef}
                  className="space-y-1.5 pr-0.5"
                >
                  {selectedItems.map((item) => (
                    <div
                      key={`selected-wrap-${item.name}`}
                      data-selected-meal-name={item.name}
                    >
                      <FoodItemRow
                        item={item}
                        selected
                        onToggle={handleToggleItem}
                        onAddWithMeasure={handleAddWithMeasure}
                        onRemove={handleRemoveItem}
                        mealBuilder
                        targetNutrition={catalogMode}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showManualForm && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    Food Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="e.g., Grilled Chicken Breast"
                    className="w-full px-4 py-3 border-2 border-gray-200 rounded-xl focus:border-green-500 outline-none text-sm"
                    style={{ fontSize: "16px" }}
                    autoFocus
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <MacroField label="Calories (kcal)" required value={manualCalories} onChange={setManualCalories} placeholder="e.g. 250" />
                  <MacroField label="Protein (g)" value={manualProtein} onChange={setManualProtein} placeholder="e.g. 30" />
                  <MacroField label="Carbs (g)" value={manualCarbs} onChange={setManualCarbs} placeholder="e.g. 20" />
                  <MacroField label="Fat (g)" value={manualFat} onChange={setManualFat} placeholder="e.g. 5" />
                  <MacroField label="Fiber (g)" value={manualFiber} onChange={setManualFiber} placeholder="e.g. 2" span />
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-600 text-sm px-4 py-3 rounded-xl">
                <span>⚠️</span>
                <span>{error}</span>
              </div>
            )}
          </div>

          {showManualForm ? (
            <div className="flex gap-3 px-4 pb-4 pt-3 border-t border-gray-100 flex-shrink-0">
              <button
                type="button"
                onClick={() => { setShowManualForm(false); setError(""); }}
                className="px-4 py-3 border-2 border-gray-200 text-gray-600 rounded-xl text-sm font-semibold"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={handleManualSave}
                className="flex-1 px-4 py-3 bg-green-600 text-white rounded-xl text-sm font-semibold"
              >
                Save Food
              </button>
            </div>
          ) : hasSelected ? (
            <FloatingMealTray
              items={selectedItems}
              totalKcal={selectedTotal}
              mealDropRef={mealDropRef}
              onOpenSheet={() => setMealSheetOpen(true)}
              onSave={handleAddSelected}
              onClear={clearMealSelection}
            />
          ) : null}

          <MealBuilderSheet
            open={mealSheetOpen && hasSelected}
            items={selectedItems}
            totalKcal={selectedTotal}
            macroSummary={macroSummary}
            onClose={() => setMealSheetOpen(false)}
            onSave={handleAddSelected}
            onClear={clearMealSelection}
            onRemove={handleRemoveItem}
            onQuantityChange={handleQuantityChange}
            plainQuantity={catalogMode}
          />

          <FlyToMealAnimation flights={flyFlights} onFlightDone={handleFlyDone} />
        </div>
        );
  }

        // ── Legacy modal (flag OFF or type-select) ────────────────────────────────
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm max-h-[90vh] flex flex-col relative">

            {showTypeSelect && !skipTypeSelect && (
              <>
                <div className="flex items-start justify-between px-4 pt-4 pb-2 flex-shrink-0">
                  <div>
                    <p className="text-sm font-bold text-gray-900 leading-snug">AI Unavailable</p>
                    <p className="text-[11px] text-gray-400 mt-0.5 leading-snug max-w-[220px]">
                      AI couldn&apos;t detect your input. Please log manually.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="p-1.5 rounded-xl hover:bg-gray-100 flex-shrink-0"
                  >
                    <X className="w-4 h-4 text-gray-400" />
                  </button>
                </div>
                <div className="px-4 pb-3">
                  <button
                    type="button"
                    onClick={() => setShowTypeSelect(false)}
                    className="w-full text-white rounded-[16px] py-3 px-4 flex flex-col items-center justify-center gap-1 transition-all active:scale-[0.97]"
                    style={{
                      background: "linear-gradient(135deg, #f97316 0%, #fb923c 60%, #fdba74 100%)",
                      boxShadow: "0 6px 18px rgba(249,115,22,0.30)",
                    }}
                  >
                    <span className="text-2xl leading-none">🍽️</span>
                    <span className="text-sm font-bold tracking-tight">Log Food</span>
                    <span className="text-[11px] font-normal opacity-80">{timeLabel || "Add it manually"}</span>
                  </button>
                </div>
              </>
            )}

            {showFoodEntry && (
              <>
                <div className="flex items-center justify-between px-4 pt-3 pb-2.5 border-b border-gray-100 flex-shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={handleBackFromFoodEntry}
                      className="p-1.5 rounded-xl hover:bg-gray-100"
                      aria-label="Back"
                    >
                      <svg className="w-4 h-4 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-bold text-gray-900">{headerTitle || "Regular food"}</h2>
                        {hasSelected && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 text-orange-700 px-2 py-0.5 text-[11px] font-semibold">
                            <ShoppingCart className="w-3 h-3" aria-hidden />
                            Cart {selectedItems.length}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400">{headerSubtitle || "Type the food item below"}</p>
                    </div>
                  </div>
                  {/* <FoodLanguageSettingsDropdown
            langId={foodLangId}
            onChange={handleFoodLangChange}
          /> */}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5">
                  {searchBar}
                  {/* {voicePendingPanel} */}

                  {hasTypedQuery && renderCatalogResults(false)}

                  {!showManualForm && catalogMode && usualCombo.length > 0 && !hasTypedQuery && (
                    <div>
                      <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5 px-1">
                        {drySaladUsualComboTitle(drySaladSlot)}
                      </p>
                      <div className="space-y-1.5">{renderFoodRows(usualCombo, "usual", false)}</div>
                    </div>
                  )}

                  {!hasTypedQuery && renderCatalogResults(false)}

                  {!showManualForm && hasSelected && (
                    <div className="bg-orange-50 border border-orange-200 rounded-xl px-3 py-2.5">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-semibold text-orange-700">
                          {selectedItems.length} item{selectedItems.length > 1 ? "s" : ""} · {selectedTotal} kcal total
                        </p>
                        <button type="button" onClick={clearMealSelection} className="text-[11px] text-orange-400 font-medium">
                          Clear all
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {selectedItems.map((item) => {
                          const count = Number(item.servings);
                          const servings = Number.isFinite(count) && count > 0 ? count : 1;
                          const kcal = Math.round((item.calories ?? 0) * servings);
                          return (
                            <div key={item.name} className="relative bg-white border border-orange-100 rounded-xl px-2.5 py-2 pr-8">
                              <button
                                type="button"
                                onClick={() => handleToggleItem(item)}
                                className="absolute top-0.5 right-1 p-0.5 rounded-md text-gray-400 hover:text-red-500 hover:bg-red-50 active:scale-95 transition-all"
                                aria-label={`Remove ${item.name}`}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-gray-800 break-words leading-snug">
                                  {formatBilingualFoodName(item, foodLangId)}
                                </p>
                                <div className="flex items-center justify-between gap-2 mt-1">
                                  <p className="text-[11px] text-orange-600 font-semibold">{kcal} kcal</p>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={item.servings ?? 1}
                                    onChange={(e) => handleQuantityChange(item.name, e.target.value)}
                                    className="w-12 text-center border border-orange-200 rounded-lg px-1.5 py-1 text-xs"
                                    style={{ fontSize: "14px" }}
                                    aria-label={`Quantity for ${item.name}`}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {showManualForm && (
                    <div className="space-y-4">
                      <MacroField label="Food Name" required value={manualName} onChange={setManualName} placeholder="e.g. Chicken" />
                      <div className="grid grid-cols-2 gap-3">
                        <MacroField label="Calories (kcal)" required value={manualCalories} onChange={setManualCalories} placeholder="250" />
                        <MacroField label="Protein (g)" value={manualProtein} onChange={setManualProtein} placeholder="30" />
                        <MacroField label="Carbs (g)" value={manualCarbs} onChange={setManualCarbs} placeholder="20" />
                        <MacroField label="Fat (g)" value={manualFat} onChange={setManualFat} placeholder="5" />
                      </div>
                    </div>
                  )}

                  {error && (
                    <div className="bg-red-50 border border-red-200 text-red-600 text-sm px-4 py-3 rounded-xl">{error}</div>
                  )}
                </div>

                <div className="flex gap-3 px-5 pb-3 pt-3 border-t border-gray-100 flex-shrink-0">
                  {showManualForm ? (
                    <>
                      <button type="button" onClick={() => setShowManualForm(false)} className="px-4 py-3 border-2 border-gray-200 rounded-xl text-sm font-semibold">← Back</button>
                      <button type="button" onClick={handleManualSave} className="flex-1 px-4 py-3 bg-orange-500 text-white rounded-xl text-sm font-semibold">Save Food</button>
                    </>
                  ) : hasSelected ? (
                    <>
                      <button type="button" onClick={clearMealSelection} className="px-4 py-3 border-2 border-gray-200 rounded-xl text-sm font-semibold">Clear</button>
                      <button type="button" onClick={handleAddSelected} className="flex-1 px-4 py-3 bg-green-600 text-white rounded-xl text-sm font-semibold flex items-center justify-center gap-2">
                        <Check className="w-4 h-4" /> Save
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={handleClose} className="flex-1 px-4 py-3 border-2 border-gray-300 rounded-xl text-sm font-semibold">Cancel</button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        );
};

        const QTY_STEP_G_ML = 10;
        const QTY_STEP_PCS = 1;
        const QTY_MIN_G_ML = 1;
        const QTY_MIN_PCS = 0.5;

        function bumpMeasureQuantity(unit, raw, delta) {
  const n = Number(raw);
        const isPcs = unit === "pcs";
        const step = isPcs ? QTY_STEP_PCS : QTY_STEP_G_ML;
        const min = isPcs ? QTY_MIN_PCS : QTY_MIN_G_ML;
  const base = Number.isFinite(n) && n > 0 ? n : (isPcs ? 1 : 100);
        const next = Math.round((base + (delta || step)) * 100) / 100;
        return String(Math.max(min, next));
}

        const FoodItemRow = ({
          item,
          selected,
          onToggle,
          onAddWithMeasure,
          onRemove,
          mealBuilder = false,
          targetNutrition = false,
}) => {
  const portion = item.portion || item.portion_label;
        const units = availableMeasureUnits(item);
        const defaults = defaultMeasureForItem(item);
        const [unit, setUnit] = useState(defaults.unit);
        const [quantity, setQuantity] = useState(String(defaults.quantity));

  useEffect(() => {
    const next = defaultMeasureForItem(item);
        setUnit(next.unit);
        setQuantity(String(next.quantity));
  }, [item?.name, item?.weight_g, item?.unit, item?.isLiquid, item?.is_liquid]);

        // Target Nutrition keeps the catalog amount under the name. No g/ml switch, no qty box.
        const viewerLangId = useViewerFoodLang();
        const labelName = formatBilingualFoodName(item, viewerLangId) || item.displayName || item.name;

        if (mealBuilder && targetNutrition) {
    const catalogPreview = previewMeasureNutrition(item, defaults);
        return (
        <button
          type="button"
          onClick={(e) => onToggle(item, e)}
          aria-label={selected ? `Remove ${labelName}` : `Add ${labelName}`}
          className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 border-2 transition-colors text-left ${selected ? "bg-green-50 border-green-500" : "bg-white border-gray-200 hover:border-green-300"
            }`}
        >
          <div className="flex-1 min-w-0">
            <p className={`text-sm font-medium leading-snug line-clamp-2 break-words ${selected ? "text-green-900" : "text-gray-800"}`}>
              {labelName}
            </p>
            <p className="text-xs text-gray-400 mt-0.5 leading-snug">
              {catalogPreview.portionLabel ? <span>{catalogPreview.portionLabel} · </span> : (portion ? <span>{portion} · </span> : null)}
              {catalogPreview.calories ?? item.calories ?? "?"} kcal
              {catalogPreview.protein != null && catalogPreview.protein > 0
                ? ` · ${catalogPreview.protein}g protein`
                : (item.protein ? ` · ${item.protein}g protein` : "")}
            </p>
          </div>
          <span
            aria-hidden="true"
            className={`flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center font-bold text-lg ${selected
                ? "bg-green-600 text-white"
                : "bg-green-50 text-green-700 border-2 border-green-300"
              }`}
          >
            {selected ? <Check className="w-4 h-4" /> : "+"}
          </span>
        </button>
        );
  }

        if (mealBuilder) {
    const unitLabel = unit === "pcs" ? "pcs" : unit;
        // Live preview: 1 pcs → 135 kcal, 2 pcs → 270; always from 1-piece base.
        const preview = previewMeasureNutrition(item, {unit, quantity});
        return (
        <div
          className={`w-full rounded-xl px-3 py-2.5 border-2 transition-colors ${selected ? "bg-green-50 border-green-500" : "bg-white border-gray-200"
            }`}
        >
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0 pr-1">
              <p className={`text-sm font-medium leading-snug line-clamp-2 break-words ${selected ? "text-green-900" : "text-gray-800"}`}>
                {labelName}
              </p>
              <p className="text-xs text-gray-400 mt-0.5 leading-snug">
                {preview.portionLabel ? <span>{preview.portionLabel} · </span> : null}
                {preview.calories ?? item.calories ?? "?"} kcal
                {preview.protein != null && preview.protein > 0
                  ? ` · ${preview.protein}g protein`
                  : (item.protein && unit !== "pcs" ? ` · ${item.protein}g protein` : "")}
              </p>
            </div>
            {selected && (
              <button
                type="button"
                onClick={() => onRemove?.(item)}
                aria-label={`Remove ${item.name}`}
                className="flex-shrink-0 w-8 h-8 rounded-full bg-green-600 text-white flex items-center justify-center"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-2 w-full">
            {/* Piece foods: pcs only — no g/ml radios. Others: g + ml. */}
            {units.length > 1 && (
              <div
                className="flex items-center gap-2.5 flex-shrink-0"
                role="radiogroup"
                aria-label={`Unit for ${item.name}`}
              >
                {units.map((option) => {
                  const active = unit === option;
                  const label = option === "pcs" ? "pcs" : option;
                  return (
                    <label
                      key={option}
                      className="inline-flex items-center gap-1 cursor-pointer select-none"
                    >
                      <input
                        type="radio"
                        name={`measure-unit-${item.name}`}
                        value={option}
                        checked={active}
                        onChange={() => {
                          setUnit(option);
                          if (option === "pcs") setQuantity("1");
                          else if (unit === "pcs") {
                            setQuantity(String(defaultMeasureForItem({ ...item, unit: option }).quantity));
                          }
                        }}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-2 ${active ? "border-green-600 bg-white" : "border-gray-300 bg-white"
                          }`}
                      >
                        {active && <span className="h-1.5 w-1.5 rounded-full bg-green-600" />}
                      </span>
                      <span className={`text-xs font-medium ${active ? "text-gray-900" : "text-gray-600"}`}>
                        {label}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            {unit === "pcs" && units.length === 1 && (
              <span className="text-xs font-semibold text-gray-600 flex-shrink-0">pcs</span>
            )}

            <div
              className="flex items-center h-9 flex-1 min-w-[7.5rem] rounded-lg border border-green-200 bg-white overflow-hidden"
              role="group"
              aria-label={`Quantity in ${unitLabel}`}
            >
              <button
                type="button"
                aria-label="Decrease quantity"
                className="w-9 h-9 flex items-center justify-center text-green-700 active:bg-green-50 flex-shrink-0"
                onClick={() => setQuantity((q) => bumpMeasureQuantity(unit, q, unit === "pcs" ? -QTY_STEP_PCS : -QTY_STEP_G_ML))}
              >
                <Minus className="w-4 h-4" strokeWidth={2.5} />
              </button>
              <input
                type="number"
                inputMode="decimal"
                min={unit === "pcs" ? QTY_MIN_PCS : QTY_MIN_G_ML}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="flex-1 min-w-0 w-full text-center border-x border-green-100 outline-none text-sm bg-white py-1.5"
                style={{ fontSize: "16px" }}
                aria-label={`Quantity for ${item.name}`}
              />
              <span className="text-xs font-semibold text-gray-500 pr-1.5 flex-shrink-0">{unitLabel}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                className="w-9 h-9 flex items-center justify-center text-green-700 active:bg-green-50 flex-shrink-0"
                onClick={() => setQuantity((q) => bumpMeasureQuantity(unit, q, unit === "pcs" ? QTY_STEP_PCS : QTY_STEP_G_ML))}
              >
                <Plus className="w-4 h-4" strokeWidth={2.5} />
              </button>
            </div>

            <button
              type="button"
              aria-label={
                selected
                  ? `Update ${item.name} to ${quantity || "?"} ${unitLabel}`
                  : `Add ${quantity || "?"} ${unitLabel} ${item.name}`
              }
              onClick={(e) => onAddWithMeasure?.(item, { unit, quantity }, e)}
              className={`flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center font-bold text-lg ml-auto ${selected
                  ? "bg-green-600 text-white"
                  : "bg-green-50 text-green-700 border-2 border-green-300"
                }`}
            >
              +
            </button>
          </div>
        </div>
        );
  }

        return (
        <button
          type="button"
          onClick={(e) => onToggle(item, e)}
          className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 border-2 transition-colors text-left ${selected ? "bg-orange-50 border-orange-400" : "bg-white border-gray-200 hover:border-orange-300"
            }`}
        >
          <div className={`flex-shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center ${selected ? "bg-orange-500 border-orange-500" : "border-gray-300"
            }`}>
            {selected && <Check className="w-3 h-3 text-white" />}
          </div>
          <div className="flex-1 min-w-0">
            <p className={`text-sm font-medium truncate ${selected ? "text-orange-800" : "text-gray-800"}`}>{labelName}</p>
            <p className="text-xs text-gray-400 mt-0.5">
              {portion ? <span>{portion} · </span> : null}
              {item.calories ?? "?"} kcal
            </p>
          </div>
        </button>
        );
};

        const MacroField = ({label, value, onChange, placeholder, required, span}) => (
        <div className={span ? "col-span-2" : ""}>
          <label className="block text-xs font-semibold text-gray-600 mb-1">
            {label} {required && <span className="text-red-500">*</span>}
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-xl focus:border-orange-400 focus:outline-none text-sm"
            style={{ fontSize: "16px" }}
          />
        </div>
        );

        export default SmartFoodSearchModal;
