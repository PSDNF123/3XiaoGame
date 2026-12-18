package com.xianxiashop.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {
    private static final int MAX_REDIRECTS = 6;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = pm.getPackageInfo(ctx.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            ret.put("versionCode", versionCode);
            ret.put("packageName", ctx.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read app version: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            allowed = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        if (!downloading.compareAndSet(false, true)) {
            call.reject("Already downloading an update.");
            return;
        }
        cancelRequested.set(false);

        List<String> candidateUrls = new ArrayList<>();
        JSArray urlsArr = call.getArray("urls");
        if (urlsArr != null) {
            for (int i = 0; i < urlsArr.length(); i++) {
                try {
                    String u = urlsArr.getString(i);
                    if (u != null && (u.startsWith("https://") || u.startsWith("http://"))) {
                        candidateUrls.add(u.trim());
                    }
                } catch (JSONException ignored) {
                }
            }
        }
        String singleUrl = call.getString("url");
        if (singleUrl != null && !singleUrl.trim().isEmpty() && !candidateUrls.contains(singleUrl.trim())) {
            candidateUrls.add(singleUrl.trim());
        }

        if (candidateUrls.isEmpty()) {
            downloading.set(false);
            call.reject("No valid APK download URL provided.");
            return;
        }

        String expectedSha256 = call.getString("expectedSha256", "");
        String expectedClean = expectedSha256 != null ? expectedSha256.trim().toLowerCase(Locale.US) : "";

        executor.execute(() -> {
            try {
                File updateDir = new File(getContext().getCacheDir(), "updates");
                if (!updateDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    updateDir.mkdirs();
                }
                File partFile = new File(updateDir, "update.apk.part");
                File apkFile = new File(updateDir, "update.apk");

                Exception lastErr = null;
                String usedUrl = null;

                for (String urlStr : candidateUrls) {
                    if (cancelRequested.get()) {
                        throw new IOException("Download canceled by user.");
                    }
                    try {
                        if (partFile.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            partFile.delete();
                        }
                        String actualSha = downloadWithRedirects(urlStr, partFile);
                        verifyApkFile(partFile, expectedClean, actualSha);
                        if (apkFile.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            apkFile.delete();
                        }
                        if (!partFile.renameTo(apkFile)) {
                            throw new IOException("Failed to finalize downloaded APK file.");
                        }
                        usedUrl = urlStr;
                        break;
                    } catch (Exception e) {
                        lastErr = e;
                        if (cancelRequested.get()) {
                            throw e;
                        }
                    }
                }

                if (usedUrl == null) {
                    throw lastErr != null ? lastErr : new IOException("All download mirrors failed.");
                }

                launchApkInstaller(apkFile);

                JSObject ret = new JSObject();
                ret.put("installed", true);
                ret.put("url", usedUrl);
                ret.put("path", apkFile.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Update failed.", e);
            } finally {
                downloading.set(false);
            }
        });
    }

    private String downloadWithRedirects(String initialUrl, File destFile) throws Exception {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;
        try {
            for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
                URL url = new URL(currentUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setRequestProperty("User-Agent", "XianxiaShopUpdater/1.0 Android");
                conn.connect();

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (location == null || location.isEmpty()) {
                        throw new IOException("Redirect without Location header.");
                    }
                    URL nextUrl = new URL(url, location);
                    currentUrl = nextUrl.toExternalForm();
                    continue;
                }

                if (code < 200 || code >= 300) {
                    throw new IOException("HTTP " + code + " from " + currentUrl);
                }

                long totalBytes = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(destFile)) {
                    byte[] buf = new byte[16384];
                    long downloaded = 0;
                    int lastPercent = -1;
                    long lastEmitMs = 0;
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        if (cancelRequested.get()) {
                            throw new IOException("Download canceled by user.");
                        }
                        out.write(buf, 0, read);
                        digest.update(buf, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        int pct = totalBytes > 0 ? (int) Math.min(100, (downloaded * 100L) / totalBytes) : -1;
                        if (pct != lastPercent || now - lastEmitMs >= 200) {
                            lastPercent = pct;
                            lastEmitMs = now;
                            JSObject prog = new JSObject();
                            prog.put("percent", pct);
                            prog.put("downloadedBytes", downloaded);
                            prog.put("totalBytes", totalBytes);
                            prog.put("url", initialUrl);
                            notifyListeners("downloadProgress", prog);
                        }
                    }
                    out.flush();
                }

                JSObject doneProg = new JSObject();
                doneProg.put("percent", 100);
                doneProg.put("downloadedBytes", destFile.length());
                doneProg.put("totalBytes", destFile.length());
                doneProg.put("url", initialUrl);
                notifyListeners("downloadProgress", doneProg);

                return bytesToHex(digest.digest());
            }
            throw new IOException("Too many HTTP redirects.");
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void verifyApkFile(File file, String expectedSha256, String actualSha256) throws IOException {
        if (!file.exists() || file.length() < 4096) {
            throw new IOException("Downloaded file is too small or empty.");
        }
        byte[] magic = new byte[4];
        try (InputStream in = new BufferedInputStream(new java.io.FileInputStream(file))) {
            int n = in.read(magic);
            if (n < 4 || magic[0] != 0x50 || magic[1] != 0x4B || magic[2] != 0x03 || magic[3] != 0x04) {
                throw new IOException("Downloaded file is not a valid APK package.");
            }
        }
        if (!expectedSha256.isEmpty() && !expectedSha256.equals(actualSha256)) {
            throw new IOException("APK SHA-256 verification failed.");
        }
    }

    private void launchApkInstaller(File apkFile) {
        Context ctx = getContext();
        Uri contentUri = FileProvider.getUriForFile(
            ctx,
            ctx.getPackageName() + ".fileprovider",
            apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(intent);
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }
}
