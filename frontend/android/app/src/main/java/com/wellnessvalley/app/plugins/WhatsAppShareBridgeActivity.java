package com.wellnessvalley.app.plugins;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

/**
 * Sequential WhatsApp BCM share:
 * 1. Open the exact member chat and wait until WhatsApp has that conversation.
 * 2. Bring this activity back so the image share can launch.
 * 3. Share the card image + caption to that same jid only.
 *
 * Click-to-chat and ACTION_SEND are never started together, so WhatsApp
 * does not land on the contact picker or a caption-only chat.
 */
public class WhatsAppShareBridgeActivity extends Activity {
    public static final String EXTRA_IMAGE_URI = "imageUri";
    public static final String EXTRA_MIME_TYPE = "mimeType";
    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_PHONE = "phone";
    public static final String EXTRA_PACKAGE = "packageName";

    private static final String TAG = "WhatsAppShareBridge";
    private static final long CHAT_READY_WAIT_MS = 2400;
    private static final long AFTER_FRONT_WAIT_MS = 450;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean chatOpened = false;
    private boolean shareScheduled = false;
    private boolean shareLaunched = false;

    private Uri imageUri;
    private String mimeType;
    private String caption;
    private String phone;
    private String whatsAppPackage;

    private final Runnable shareAfterChatReady = this::bringFrontThenShare;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        readExtras(getIntent());
        if (imageUri == null || phone == null || phone.isEmpty() || whatsAppPackage == null) {
            Log.e(TAG, "Missing share extras");
            finish();
            return;
        }
        openExactChat();
        // If WhatsApp does not pause this activity, still share after the wait.
        handler.postDelayed(() -> {
            if (chatOpened && !shareScheduled && !shareLaunched) {
                shareScheduled = true;
                shareAfterChatReady.run();
            }
        }, CHAT_READY_WAIT_MS + 500);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // WhatsApp is now in front. Wait until that chat exists, then share the card.
        if (chatOpened && !shareScheduled && !shareLaunched) {
            shareScheduled = true;
            handler.postDelayed(shareAfterChatReady, CHAT_READY_WAIT_MS);
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private void readExtras(Intent intent) {
        if (intent == null) return;
        String uriValue = intent.getStringExtra(EXTRA_IMAGE_URI);
        imageUri = uriValue != null ? Uri.parse(uriValue) : null;
        mimeType = intent.getStringExtra(EXTRA_MIME_TYPE);
        if (mimeType == null || mimeType.trim().isEmpty()) {
            mimeType = "image/jpeg";
        }
        caption = intent.getStringExtra(EXTRA_TEXT);
        phone = intent.getStringExtra(EXTRA_PHONE);
        whatsAppPackage = intent.getStringExtra(EXTRA_PACKAGE);
    }

    private void openExactChat() {
        Intent chatIntent = buildChatIntent();
        try {
            startActivity(chatIntent);
            chatOpened = true;
            Log.d(TAG, "Opened WhatsApp chat for " + phone);
        } catch (Exception firstErr) {
            Log.w(TAG, "whatsapp:// chat failed, trying https click-to-chat", firstErr);
            try {
                Intent httpsChat = new Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse("https://api.whatsapp.com/send?phone=" + phone)
                );
                httpsChat.setPackage(whatsAppPackage);
                startActivity(httpsChat);
                chatOpened = true;
            } catch (Exception secondErr) {
                Log.e(TAG, "Could not open WhatsApp chat", secondErr);
                finish();
            }
        }
    }

    private Intent buildChatIntent() {
        Intent chatIntent = new Intent(
                Intent.ACTION_VIEW,
                Uri.parse("whatsapp://send?phone=" + phone)
        );
        chatIntent.setPackage(whatsAppPackage);
        return chatIntent;
    }

    private void bringFrontThenShare() {
        if (shareLaunched || isFinishing()) return;
        try {
            ActivityManager am = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
            if (am != null) {
                am.moveTaskToFront(getTaskId(), 0);
            }
        } catch (Exception e) {
            Log.w(TAG, "moveTaskToFront failed", e);
        }
        try {
            Intent self = new Intent(this, WhatsAppShareBridgeActivity.class);
            self.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(self);
        } catch (Exception e) {
            Log.w(TAG, "Could not bring share bridge to front", e);
        }
        handler.postDelayed(this::shareCardToOpenChat, AFTER_FRONT_WAIT_MS);
    }

    private void shareCardToOpenChat() {
        if (shareLaunched || isFinishing()) return;
        shareLaunched = true;

        Intent shareIntent = new Intent(Intent.ACTION_SEND);
        shareIntent.setType(mimeType);
        shareIntent.setPackage(whatsAppPackage);
        shareIntent.putExtra(Intent.EXTRA_STREAM, imageUri);
        shareIntent.setClipData(ClipData.newUri(getContentResolver(), "BCM card", imageUri));
        if (caption != null && !caption.trim().isEmpty()) {
            shareIntent.putExtra(Intent.EXTRA_TEXT, caption);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, caption);
        }
        shareIntent.putExtra("jid", phone + "@s.whatsapp.net");
        shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            grantUriPermission(whatsAppPackage, imageUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception e) {
            Log.w(TAG, "grantUriPermission failed", e);
        }

        try {
            startActivity(shareIntent);
            Log.d(TAG, "Shared BCM card + caption to jid " + phone);
        } catch (Exception e) {
            Log.e(TAG, "Image share to WhatsApp chat failed", e);
        }
        finish();
    }
}
