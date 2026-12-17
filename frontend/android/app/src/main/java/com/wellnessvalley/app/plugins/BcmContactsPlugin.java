package com.wellnessvalley.app.plugins;

import android.Manifest;
import android.app.Activity;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * BCM device-contact insert. ColorOS/OPPO often rejects community-plugin
 * applyBatch with null account. Try ContentValues insert against known
 * accounts, then open the system Add Contact screen (always works on OEM).
 */
@CapacitorPlugin(
        name = "BcmContacts",
        permissions = {
                @Permission(
                        strings = {
                                Manifest.permission.READ_CONTACTS,
                                Manifest.permission.WRITE_CONTACTS
                        },
                        alias = "contacts"
                )
        }
)
public class BcmContactsPlugin extends Plugin {
    private static final String TAG = "BcmContactsPlugin";

    @PluginMethod
    public void createContact(PluginCall call) {
        String displayName = trimToNull(call.getString("displayName"));
        String phone = trimToNull(call.getString("phone"));
        String note = call.getString("note", "");

        if (displayName == null || phone == null) {
            call.reject("displayName and phone are required");
            return;
        }

        boolean canWrite = ContextCompat.checkSelfPermission(
                getContext(), Manifest.permission.WRITE_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED;

        String existingId = lookupContactIdByPhone(phone);
        if (existingId != null && !existingId.isEmpty() && canWrite) {
            JSObject result = new JSObject();
            result.put("contactId", existingId);
            result.put("openedEditor", false);
            result.put("alreadyExisted", true);
            call.resolve(result);
            return;
        }

        if (canWrite) {
            String contactId = trySilentInsert(displayName, phone, note);
            if (contactId != null && !contactId.isEmpty()) {
                String lookupId = lookupContactIdByPhone(phone);
                JSObject result = new JSObject();
                result.put("contactId", lookupId != null && !lookupId.isEmpty() ? lookupId : contactId);
                result.put("openedEditor", false);
                result.put("alreadyExisted", false);
                call.resolve(result);
                return;
            }
            Log.w(TAG, "Silent insert failed; opening system contact editor");
        } else {
            Log.w(TAG, "WRITE_CONTACTS not granted; opening system contact editor");
        }

        boolean opened = openSystemContactEditor(displayName, phone, note);
        if (!opened) {
            call.reject("Could not insert contact or open Contacts editor");
            return;
        }
        JSObject result = new JSObject();
        result.put("contactId", "");
        result.put("openedEditor", true);
        call.resolve(result);
    }

    @PluginMethod
    public void findByPhone(PluginCall call) {
        String phone = trimToNull(call.getString("phone"));
        JSObject result = new JSObject();
        if (phone == null) {
            result.put("exists", false);
            result.put("contactId", "");
            call.resolve(result);
            return;
        }
        String contactId = lookupContactIdByPhone(phone);
        boolean exists = contactId != null && !contactId.isEmpty();
        result.put("exists", exists);
        result.put("contactId", exists ? contactId : "");
        call.resolve(result);
    }

    private String lookupContactIdByPhone(String phone) {
        boolean canRead = ContextCompat.checkSelfPermission(
                getContext(), Manifest.permission.READ_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED;
        if (!canRead || phone == null) return null;

        String[] probes = buildPhoneLookupProbes(phone);
        for (String probe : probes) {
            String id = queryPhoneLookup(probe);
            if (id != null && !id.isEmpty()) return id;
        }
        return null;
    }

    private String[] buildPhoneLookupProbes(String phone) {
        String digits = phone.replaceAll("[^0-9]", "");
        java.util.LinkedHashSet<String> probes = new java.util.LinkedHashSet<>();
        probes.add(phone);
        if (!digits.isEmpty()) {
            probes.add(digits);
            probes.add("+" + digits);
            if (digits.length() == 10) {
                probes.add("+91" + digits);
                probes.add("91" + digits);
            } else if (digits.length() == 12 && digits.startsWith("91")) {
                probes.add("+" + digits);
                probes.add(digits.substring(2));
            }
        }
        return probes.toArray(new String[0]);
    }

    private String queryPhoneLookup(String phone) {
        Uri uri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(phone)
        );
        try (Cursor cursor = getContext().getContentResolver().query(
                uri,
                new String[]{ContactsContract.PhoneLookup._ID},
                null,
                null,
                null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                String id = cursor.getString(0);
                if (id != null && !id.isEmpty()) return id;
            }
        } catch (Exception e) {
            Log.w(TAG, "PhoneLookup failed for probe", e);
        }
        return null;
    }

    private String trySilentInsert(String displayName, String phone, String note) {
        List<String[]> accounts = buildAccountAttempts();
        for (String[] account : accounts) {
            try {
                String id = insertViaContentValues(displayName, phone, note, account[0], account[1]);
                if (id != null && !id.isEmpty()) {
                    return id;
                }
            } catch (Exception e) {
                Log.w(TAG, "insertViaContentValues failed type=" + account[1], e);
                if (note != null && !note.trim().isEmpty()) {
                    try {
                        String id = insertViaContentValues(displayName, phone, "", account[0], account[1]);
                        if (id != null && !id.isEmpty()) {
                            return id;
                        }
                    } catch (Exception retryErr) {
                        Log.w(TAG, "insert retry without note failed", retryErr);
                    }
                }
            }
        }
        return null;
    }

    private List<String[]> buildAccountAttempts() {
        List<String[]> attempts = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();

        queryAccounts(ContactsContract.Settings.CONTENT_URI, attempts, seen);
        queryAccounts(ContactsContract.RawContacts.CONTENT_URI, attempts, seen);

        // Local-device first (omit ACCOUNT_* entirely).
        addAttempt(attempts, seen, null, null);
        addAttempt(attempts, seen, "Phone", "com.android.localphone");
        addAttempt(attempts, seen, "Phone", "com.android.contacts.defaultaccount");
        addAttempt(attempts, seen, "Phone", "com.google");
        addAttempt(attempts, seen, "Phone", "com.oppo.contacts");
        addAttempt(attempts, seen, "Phone", "com.oplus.contacts");
        addAttempt(attempts, seen, "Device", "com.android.localphone");
        addAttempt(attempts, seen, "Phone", "vnd.sec.contact.phone");
        return attempts;
    }

    private void queryAccounts(Uri uri, List<String[]> attempts, Set<String> seen) {
        try (Cursor cursor = getContext().getContentResolver().query(
                uri,
                new String[]{
                        ContactsContract.RawContacts.ACCOUNT_NAME,
                        ContactsContract.RawContacts.ACCOUNT_TYPE
                },
                null,
                null,
                null
        )) {
            int n = 0;
            while (cursor != null && cursor.moveToNext() && n < 40) {
                n++;
                addAttempt(attempts, seen, cursor.getString(0), cursor.getString(1));
            }
        } catch (Exception e) {
            Log.w(TAG, "account query failed for " + uri, e);
        }
    }

    private static void addAttempt(List<String[]> attempts, Set<String> seen, String name, String type) {
        String key = String.valueOf(name) + "\0" + type;
        if (seen.add(key)) {
            attempts.add(new String[]{name, type});
        }
    }

    private String insertViaContentValues(
            String displayName,
            String phone,
            String note,
            String accountName,
            String accountType
    ) {
        ContentValues raw = new ContentValues();
        if (accountName != null || accountType != null) {
            raw.put(ContactsContract.RawContacts.ACCOUNT_NAME, accountName);
            raw.put(ContactsContract.RawContacts.ACCOUNT_TYPE, accountType);
        }
        Uri rawUri = getContext().getContentResolver().insert(
                ContactsContract.RawContacts.CONTENT_URI, raw
        );
        if (rawUri == null) {
            return null;
        }
        long rawId = ContentUris.parseId(rawUri);

        ContentValues nameValues = new ContentValues();
        nameValues.put(ContactsContract.Data.RAW_CONTACT_ID, rawId);
        nameValues.put(
                ContactsContract.Data.MIMETYPE,
                ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE
        );
        nameValues.put(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, displayName);
        nameValues.put(ContactsContract.CommonDataKinds.StructuredName.GIVEN_NAME, displayName);
        if (getContext().getContentResolver().insert(ContactsContract.Data.CONTENT_URI, nameValues) == null) {
            return null;
        }

        ContentValues phoneValues = new ContentValues();
        phoneValues.put(ContactsContract.Data.RAW_CONTACT_ID, rawId);
        phoneValues.put(
                ContactsContract.Data.MIMETYPE,
                ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE
        );
        phoneValues.put(ContactsContract.CommonDataKinds.Phone.NUMBER, phone);
        phoneValues.put(
                ContactsContract.CommonDataKinds.Phone.TYPE,
                ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
        );
        if (getContext().getContentResolver().insert(ContactsContract.Data.CONTENT_URI, phoneValues) == null) {
            return null;
        }

        if (note != null && !note.trim().isEmpty()) {
            ContentValues noteValues = new ContentValues();
            noteValues.put(ContactsContract.Data.RAW_CONTACT_ID, rawId);
            noteValues.put(
                    ContactsContract.Data.MIMETYPE,
                    ContactsContract.CommonDataKinds.Note.CONTENT_ITEM_TYPE
            );
            noteValues.put(ContactsContract.CommonDataKinds.Note.NOTE, note);
            getContext().getContentResolver().insert(ContactsContract.Data.CONTENT_URI, noteValues);
        }

        try (Cursor cursor = getContext().getContentResolver().query(
                ContentUris.withAppendedId(ContactsContract.RawContacts.CONTENT_URI, rawId),
                new String[]{ContactsContract.RawContacts.CONTACT_ID},
                null,
                null,
                null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                String contactId = cursor.getString(0);
                if (contactId != null && !contactId.isEmpty()) {
                    return contactId;
                }
            }
        }
        return String.valueOf(rawId);
    }

    private boolean openSystemContactEditor(String displayName, String phone, String note) {
        Activity activity = getActivity();
        if (activity == null) {
            return false;
        }
        Intent intent = new Intent(Intent.ACTION_INSERT);
        intent.setType(ContactsContract.RawContacts.CONTENT_TYPE);
        intent.putExtra(ContactsContract.Intents.Insert.NAME, displayName);
        intent.putExtra(ContactsContract.Intents.Insert.PHONE, phone);
        intent.putExtra(
                ContactsContract.Intents.Insert.PHONE_TYPE,
                ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
        );
        if (note != null && !note.trim().isEmpty()) {
            intent.putExtra(ContactsContract.Intents.Insert.NOTES, note);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.runOnUiThread(() -> activity.startActivity(intent));
            return true;
        } catch (Exception e) {
            Log.e(TAG, "startActivity Add Contact failed", e);
            return false;
        }
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
