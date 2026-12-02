/**
 * Profile: Translation and Living city — saved once for all event registrations.
 * Community Position lives on the profile, under Community ID.
 */
import React from 'react';
import CityAutocompleteInput from '../../../../shared/components/CityAutocompleteInput';
import {
  EVENT_TRANSLATION_OPTIONS,
  EVENT_YOUR_CITY_MAX_LENGTH,
} from '../../domain/eventProfilePrefs';

const selectClass =
  'w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none bg-white text-gray-900';

function PrefSelect({ id, label, value, options, onChange, placeholder }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-1">
        {label}
      </label>
      <select
        id={id}
        name={id}
        value={value || ''}
        onChange={(event) => onChange(event.target.value)}
        className={selectClass}
        style={{ fontSize: '16px' }}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function EventProfilePrefsFields({
  eventTranslation,
  setEventTranslation,
  eventYourCity,
  setEventYourCity,
  onCityValidityChange,
}) {
  return (
    <div className="space-y-4 rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
      <p className="text-sm font-semibold text-gray-800">Event registration details</p>
      <PrefSelect
        id="profile-event-translation"
        label="Translation"
        value={eventTranslation}
        options={EVENT_TRANSLATION_OPTIONS}
        placeholder="Choose translation"
        onChange={setEventTranslation}
      />
      <div>
        <label htmlFor="profile-event-your-city" className="block text-sm font-medium text-gray-700 mb-1">
          Living city
        </label>
        <CityAutocompleteInput
          id="profile-event-your-city"
          name="profile-event-your-city"
          value={eventYourCity}
          onChange={setEventYourCity}
          onValidityChange={onCityValidityChange}
          allowCustom={false}
          maxLength={EVENT_YOUR_CITY_MAX_LENGTH}
          placeholder="Type your living city"
        />
      </div>
    </div>
  );
}
