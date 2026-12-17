package com.wellnessvalley.app.plugins;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import android.util.Base64;
import android.util.Log;

/**
 * Custom plugin to share images without compression on Android
 * This plugin properly configures the share intent to preserve image quality
 * especially for WhatsApp which compresses images by default
 */
@CapacitorPlugin(name = "WhatsAppShare")
public class WhatsAppSharePlugin extends Plugin {
    private static final String TAG = "WhatsAppSharePlugin";
    private static final String WHATSAPP_PACKAGE = "com.whatsapp";
    private static final String WHATSAPP_BUSINESS_PACKAGE = "com.whatsapp.w4b";
    /** WhatsApp needs a moment to create a chat for a first-time number. */
    private static final int PRIME_CHAT_DELAY_MS = 750;
    private static final String[] WHATSAPP_PACKAGES = {
        WHATSAPP_PACKAGE,
        WHATSAPP_BUSINESS_PACKAGE
    };

    private Uri writeCacheImageUri(String base64Data, String fileName) throws IOException {
        String cleanBase64 = base64Data.contains(",") ? base64Data.split(",")[1] : base64Data;
        byte[] imageBytes = Base64.decode(cleanBase64, Base64.DEFAULT);
        Log.d(TAG, "Image decoded: " + imageBytes.length + " bytes (" + (imageBytes.length / 1024) + " KB)");

        File cacheDir = getContext().getCacheDir();
        File imageFile = new File(cacheDir, fileName);

        try (FileOutputStream fos = new FileOutputStream(imageFile)) {
            fos.write(imageBytes);
            fos.flush();
        }

        Log.d(TAG, "Image saved to: " + imageFile.getAbsolutePath() + " (" + imageFile.length() + " bytes)");

        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (imageFile.exists()) {
                imageFile.delete();
            }
        }, 120000);

        String authority = getContext().getPackageName() + ".fileprovider";
        return FileProvider.getUriForFile(getContext(), authority, imageFile);
    }

    private String resolveWhatsAppPackage(Intent baseIntent) {
        PackageManager pm = getContext().getPackageManager();
        for (String pkg : WHATSAPP_PACKAGES) {
            Intent probe = new Intent(baseIntent);
            probe.setPackage(pkg);
            if (probe.resolveActivity(pm) != null) {
                return pkg;
            }
        }
        return null;
    }

    private String findInstalledWhatsAppPackage() {
        for (String pkg : WHATSAPP_PACKAGES) {
            if (isAppInstalled(pkg)) {
                return pkg;
            }
        }
        return null;
    }

    private void launchActivity(Intent intent) {
        Activity activity = getActivity();
        if (activity != null && !activity.isFinishing()) {
            activity.startActivity(intent);
        } else {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
    }

    /**
     * Share an image with full quality (no compression)
     * @param call - Contains base64Data, fileName, title, text
     */
    @PluginMethod
    public void shareImage(PluginCall call) {
        try {
            String base64Data = call.getString("base64Data");
            String mimeType = call.getString("mimeType", "image/png");
            String defaultExt = "image/jpeg".equals(mimeType) ? ".jpg" : ".png";
            String fileName = call.getString("fileName", "wellness-valley-" + System.currentTimeMillis() + defaultExt);
            String title = call.getString("title", "Share Image");
            String text = call.getString("text", "");
            
            if (base64Data == null || base64Data.isEmpty()) {
                call.reject("base64Data is required");
                return;
            }
            
            // Remove data URL prefix if present
            if (base64Data.contains(",")) {
                base64Data = base64Data.split(",")[1];
            }
            
            Log.d(TAG, "Starting image share process (HIGH QUALITY MODE)...");
            Log.d(TAG, "File name: " + fileName);
            
            // Decode base64 to bytes (NO COMPRESSION)
            byte[] imageBytes = Base64.decode(base64Data, Base64.DEFAULT);
            Log.d(TAG, "Image decoded: " + imageBytes.length + " bytes (" + (imageBytes.length / 1024) + " KB)");
            
            // Save to cache directory with NO COMPRESSION
            // PNG format preserves full quality
            File cacheDir = getContext().getCacheDir();
            File imageFile = new File(cacheDir, fileName);
            
            // Write raw PNG bytes directly (no compression)
            FileOutputStream fos = new FileOutputStream(imageFile);
            fos.write(imageBytes);
            fos.flush();
            fos.close();
            
            Log.d(TAG, "Image saved (lossless PNG): " + imageFile.length() + " bytes");
            
            Log.d(TAG, "Image saved to: " + imageFile.getAbsolutePath());
            
            // Get URI using FileProvider
            String authority = getContext().getPackageName() + ".fileprovider";
            Uri imageUri = FileProvider.getUriForFile(getContext(), authority, imageFile);
            
            Log.d(TAG, "FileProvider URI: " + imageUri.toString());
            
            // Create share intent with HIGH QUALITY configuration
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            
            // Use the MIME type matching the encoded bytes. JPEG @ 0.95 is much smaller
            // than PNG and opens the share sheet much faster while remaining visually
            // indistinguishable for UI screenshots.
            shareIntent.setType(mimeType);
            
            // Add the image URI as stream
            shareIntent.putExtra(Intent.EXTRA_STREAM, imageUri);

            // Do NOT set EXTRA_TEXT with EXTRA_STREAM. WhatsApp Android often
            // sends the same image twice (once with caption, once without).
            // Caption is copied to the clipboard by the JS share helpers instead.
            if (title != null && !title.isEmpty()) {
                shareIntent.putExtra(Intent.EXTRA_SUBJECT, title);
            }
            
            // CRITICAL FLAGS for quality preservation:
            // 1. Grant read permission so apps can access the full-quality file
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            // 2. Grant write permission (some apps need this)
            shareIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            // 3. Ensure proper activity launch
            shareIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            
            Log.d(TAG, "Share intent configured:");
            Log.d(TAG, "  - MIME type: " + mimeType);
            Log.d(TAG, "  - File size: " + imageFile.length() + " bytes");
            Log.d(TAG, "  - Permissions: READ + WRITE");
            
            // Create chooser to let user select app
            Intent chooser = Intent.createChooser(shareIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            
            Log.d(TAG, "Launching share intent...");
            
            // Start the share activity
            launchActivity(chooser);
            
            Log.d(TAG, "Γ£à Share intent launched successfully");
            
            // Schedule cleanup after 2 minutes
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                if (imageFile.exists()) {
                    boolean deleted = imageFile.delete();
                    Log.d(TAG, deleted ? "Γ£à Temp file cleaned up" : "ΓÜá∩╕Å Failed to delete temp file");
                }
            }, 120000);
            
            JSObject result = new JSObject();
            result.put("success", true);
            result.put("message", "Image shared successfully");
            call.resolve(result);
            
        } catch (Exception e) {
            Log.e(TAG, "Γ¥î Share failed: " + e.getMessage(), e);
            call.reject("Failed to share image: " + e.getMessage(), e);
        }
    }
    
    /**
     * Share image directly to WhatsApp (if installed).
     *
     * Unlike {@link #shareImage} (system chooser), package-targeted ACTION_SEND
     * can include EXTRA_TEXT as the image caption without the duplicate-photo
     * bug that appears when the generic chooser mixes STREAM + TEXT.
     */
    /**
     * Digits-only WhatsApp id (India 10-digit → 91…).
     */
    private String normalizeWhatsAppPhoneDigits(String phoneNumber) {
        if (phoneNumber == null) return null;
        String digits = phoneNumber.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return null;
        if (digits.length() == 11 && digits.startsWith("0")) {
            digits = digits.substring(1);
        }
        if (digits.length() == 10) {
            digits = "91" + digits;
        }
        if (digits.length() < 10 || digits.length() > 15) return null;
        return digits;
    }

    private boolean deviceContactExists(String phoneDigits) {
        if (phoneDigits == null || phoneDigits.isEmpty()) return false;
        boolean canRead = ContextCompat.checkSelfPermission(
                getContext(), Manifest.permission.READ_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED;
        if (!canRead) return false;

        String[] probes = new String[]{
                phoneDigits,
                "+" + phoneDigits,
                phoneDigits.length() == 12 && phoneDigits.startsWith("91")
                        ? phoneDigits.substring(2)
                        : phoneDigits,
        };
        for (String probe : probes) {
            Uri uri = Uri.withAppendedPath(
                    ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                    Uri.encode(probe)
            );
            try (Cursor cursor = getContext().getContentResolver().query(
                    uri,
                    new String[]{ContactsContract.PhoneLookup._ID},
                    null,
                    null,
                    null
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    return true;
                }
            } catch (Exception e) {
                Log.w(TAG, "Contact lookup failed for WhatsApp share", e);
            }
        }
        return false;
    }

    private Intent buildWhatsAppImageShareIntent(
            String targetPackage,
            Uri imageUri,
            String mimeType,
            String text,
            String cleanPhone
    ) {
        Intent whatsappIntent = new Intent(Intent.ACTION_SEND);
        whatsappIntent.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "image/jpeg");
        whatsappIntent.putExtra(Intent.EXTRA_STREAM, imageUri);
        if (text != null && !text.isEmpty()) {
            whatsappIntent.putExtra(Intent.EXTRA_TEXT, text);
        }
        if (cleanPhone != null) {
            whatsappIntent.putExtra("jid", cleanPhone + "@s.whatsapp.net");
            Log.d(TAG, "WhatsApp share targeted jid: " + cleanPhone);
        }
        whatsappIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        whatsappIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        whatsappIntent.setPackage(targetPackage);
        try {
            getContext().grantUriPermission(
                    targetPackage,
                    imageUri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
            );
        } catch (Exception e) {
            Log.w(TAG, "grantUriPermission failed", e);
        }
        return whatsappIntent;
    }

    private boolean primeWhatsAppChat(String targetPackage, String cleanPhone) {
        String[] urls = new String[]{
                "https://api.whatsapp.com/send?phone=" + cleanPhone,
                "whatsapp://send?phone=" + cleanPhone,
        };
        for (String url : urls) {
            try {
                Intent chatIntent = new Intent(Intent.ACTION_VIEW);
                chatIntent.setData(Uri.parse(url));
                chatIntent.setPackage(targetPackage);
                chatIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (chatIntent.resolveActivity(getContext().getPackageManager()) == null) {
                    continue;
                }
                launchActivity(chatIntent);
                Log.d(TAG, "Primed WhatsApp chat for first-time number: " + cleanPhone);
                return true;
            } catch (Exception e) {
                Log.w(TAG, "WhatsApp click-to-chat prime failed for " + url, e);
            }
        }
        return false;
    }

    private void resolveWhatsAppShare(PluginCall call, String targetPackage, String cleanPhone, boolean primed) {
        JSObject result = new JSObject();
        result.put("success", true);
        result.put("packageName", targetPackage);
        result.put("primedChat", primed);
        if (cleanPhone != null) result.put("phoneNumber", cleanPhone);
        call.resolve(result);
    }

    @PluginMethod
    public void shareToWhatsApp(PluginCall call) {
        try {
            String base64Data = call.getString("base64Data");
            String mimeType = call.getString("mimeType", "image/jpeg");
            String defaultExt = "image/png".equals(mimeType) ? ".png" : ".jpg";
            String fileName = call.getString("fileName", "wellness-valley-" + System.currentTimeMillis() + defaultExt);
            String text = call.getString("text", "");
            String phoneNumber = call.getString("phoneNumber", "");
            Boolean primeFlag = call.getBoolean("primeWhatsAppChat", false);
            
            if (base64Data == null || base64Data.isEmpty()) {
                call.reject("base64Data is required");
                return;
            }
            
            Log.d(TAG, "Starting WhatsApp direct share...");

            Uri imageUri = writeCacheImageUri(base64Data, fileName);
            String cleanPhone = normalizeWhatsAppPhoneDigits(phoneNumber);

            Intent probe = new Intent(Intent.ACTION_SEND);
            probe.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "image/jpeg");
            String targetPackage = resolveWhatsAppPackage(probe);
            if (targetPackage == null) {
                call.reject("WhatsApp is not installed");
                return;
            }

            Intent whatsappIntent = buildWhatsAppImageShareIntent(
                    targetPackage,
                    imageUri,
                    mimeType,
                    text,
                    cleanPhone
            );

            boolean shouldPrime = Boolean.TRUE.equals(primeFlag);
            if (cleanPhone != null && !deviceContactExists(cleanPhone)) {
                shouldPrime = true;
            }

            if (cleanPhone != null && shouldPrime) {
                Log.d(TAG, "First-time WhatsApp number — priming chat before image share");
                primeWhatsAppChat(targetPackage, cleanPhone);
                new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                    try {
                        launchActivity(whatsappIntent);
                        Log.d(TAG, "WhatsApp image share launched after chat prime (" + targetPackage + ")");
                        resolveWhatsAppShare(call, targetPackage, cleanPhone, true);
                    } catch (Exception delayedErr) {
                        Log.e(TAG, "Delayed WhatsApp share failed: " + delayedErr.getMessage(), delayedErr);
                        call.reject("Failed to share to WhatsApp: " + delayedErr.getMessage());
                    }
                }, PRIME_CHAT_DELAY_MS);
                return;
            }

            launchActivity(whatsappIntent);
            Log.d(TAG, "WhatsApp share launched (" + targetPackage + ")");
            resolveWhatsAppShare(call, targetPackage, cleanPhone, false);
            
        } catch (Exception e) {
            Log.e(TAG, "Γ¥î WhatsApp share failed: " + e.getMessage(), e);
            call.reject("Failed to share to WhatsApp: " + e.getMessage(), e);
        }
    }
    
    /**
     * Open WhatsApp chat with a specific phone number
     * BULLETPROOF: Uses explicit component and multiple fallback strategies
     * @param call - Contains phoneNumber
     */
    @PluginMethod
    public void openChat(PluginCall call) {
        try {
            String phoneNumber = call.getString("phoneNumber");
            
            if (phoneNumber == null || phoneNumber.isEmpty()) {
                call.reject("phoneNumber is required");
                return;
            }
            
            // Clean phone number (remove non-digits)
            String cleanPhone = phoneNumber.replaceAll("[^0-9]", "");
            
            Log.d(TAG, "========================================");
            Log.d(TAG, "OPENING WHATSAPP FOR: " + cleanPhone);
            Log.d(TAG, "========================================");
            
            // Check if WhatsApp or WhatsApp Business is installed first
            String whatsappPackage = findInstalledWhatsAppPackage();
            Log.d(TAG, "WhatsApp package installed: " + whatsappPackage);
            
            if (whatsappPackage == null) {
                call.reject("WhatsApp is not installed on this device");
                return;
            }
            
            // Strategy 1: Use explicit component with phone number data
            try {
                Log.d(TAG, "Trying Strategy 1: Explicit component with phone data");
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setPackage(whatsappPackage);
                intent.setData(Uri.parse("https://api.whatsapp.com/send?phone=" + cleanPhone));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                
                launchActivity(intent);
                
                Log.d(TAG, "Γ£à SUCCESS: WhatsApp opened via Strategy 1");
                JSObject result = new JSObject();
                result.put("success", true);
                result.put("method", "explicit_component");
                call.resolve(result);
                return;
                
            } catch (Exception e1) {
                Log.e(TAG, "Strategy 1 failed: " + e1.getMessage());
            }
            
            // Strategy 2: Direct package launch with extras
            try {
                Log.d(TAG, "Trying Strategy 2: Direct package launch");
                Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(whatsappPackage);
                if (intent != null) {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    intent.putExtra("jid", cleanPhone + "@s.whatsapp.net");
                    launchActivity(intent);
                    
                    Log.d(TAG, "SUCCESS: WhatsApp opened via Strategy 2 (" + whatsappPackage + ")");
                    JSObject result = new JSObject();
                    result.put("success", true);
                    result.put("method", "direct_launch");
                    call.resolve(result);
                    return;
                }
            } catch (Exception e2) {
                Log.e(TAG, "Strategy 2 failed: " + e2.getMessage());
            }
            
            // Strategy 3: Just open WhatsApp app
            try {
                Log.d(TAG, "Trying Strategy 3: Just open WhatsApp app");
                Intent intent = new Intent(Intent.ACTION_MAIN);
                intent.addCategory(Intent.CATEGORY_LAUNCHER);
                intent.setPackage(whatsappPackage);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                launchActivity(intent);
                
                Log.d(TAG, "Γ£à SUCCESS: WhatsApp opened via Strategy 3");
                JSObject result = new JSObject();
                result.put("success", true);
                result.put("method", "launcher");
                result.put("note", "WhatsApp opened - user should manually find contact");
                call.resolve(result);
                return;
                
            } catch (Exception e3) {
                Log.e(TAG, "Strategy 3 failed: " + e3.getMessage());
            }
            
            Log.e(TAG, "Γ¥î ALL STRATEGIES FAILED");
            call.reject("Could not open WhatsApp despite it being installed. Please check app permissions.");
            
        } catch (Exception e) {
            Log.e(TAG, "Γ¥î CRITICAL ERROR: " + e.getMessage(), e);
            call.reject("Failed to open WhatsApp: " + e.getMessage(), e);
        }
    }
    
    /**
     * Check if an app is installed
     */
    private boolean isAppInstalled(String packageName) {
        try {
            getContext().getPackageManager().getPackageInfo(packageName, 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
