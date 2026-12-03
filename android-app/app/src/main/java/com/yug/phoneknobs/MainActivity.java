package com.yug.phoneknobs;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.Intent;
import org.json.JSONObject;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.Inet4Address;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * MiniKnobsV app: a full-screen, landscape, screen-on WebView that shows the knob page served by
 * the program on your computer. Search and connection are initiated by the user.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "phoneknobs";
    private static final String KEY_URL = "server_url";
    private static final String ASSET_PREFIX = "file:///android_asset/";
    private static final String CONNECT_PAGE = ASSET_PREFIX + "connect.html";

    private static final String ID_PATH = "__miniknobsv";
    private static final int DEFAULT_PORT = 3000;

    private WebView web;
    private SharedPreferences prefs;
    private ConnectivityManager cm;
    private Network wifiNet;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile boolean onConnectScreen = true;
    private volatile boolean searching = false;
    private volatile boolean resumed = false;
    private volatile boolean destroyed = false;
    private String incomingAddress = "";
    private long lastBack = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        bindToWifi();

        web = new WebView(this);
        web.setBackgroundColor(0xFFC9C9BF);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLongClickable(false);
        web.setHapticFeedbackEnabled(false);
        web.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return true;
            }
        });
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);   // the knob page keeps your pages and values in localStorage
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setBuiltInZoomControls(false);
        s.setSupportZoom(false);

        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                onConnectScreen = url != null && url.startsWith(ASSET_PREFIX);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !onConnectScreen) {
                    showConnect("notfound");
                }
            }
        });

        acceptIntent(getIntent());
        showConnect(null);
    }

    private void acceptIntent(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data != null && "miniknobsv".equals(data.getScheme()) && "connect".equals(data.getHost())) {
            String address = normalize(data.getQueryParameter("address"));
            if (address != null) incomingAddress = address;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        acceptIntent(intent);
        showConnect(null);
    }

    private void showConnect(String state) {
        onConnectScreen = true;
        web.loadUrl(CONNECT_PAGE + (state == null ? "" : "?state=" + state));
    }

    // ------------------------------------------------------------ finding the computer

    /** Use the Wi-Fi for everything, even when it has no internet (a router or hotspot used only for this). */
    private void bindToWifi() {
        try {
            wifiNet = null;
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities nc = cm.getNetworkCapabilities(n);
                if (nc != null && nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    wifiNet = n;
                    break;
                }
            }
            cm.bindProcessToNetwork(wifiNet);   // null releases the binding
        } catch (Exception ignored) {
        }
    }

    private void discover() {
        if (searching || !onConnectScreen) return;
        searching = true;
        bindToWifi();
        new Thread(() -> {
            final String found = findServer();
            ui.post(() -> {
                searching = false;
                if (destroyed || !onConnectScreen) return;
                String value = found == null ? "null" : JSONObject.quote(found);
                web.evaluateJavascript("window.searchFinished(" + value + ")", null);
            });
        }).start();
    }

    private String findServer() {
        String saved = prefs.getString(KEY_URL, "");
        if (!saved.isEmpty() && probe(saved)) return saved;

        String advertised = findAdvertisedServer();
        if (advertised != null && probe(advertised)) return advertised;

        int savedPort = saved.isEmpty() ? DEFAULT_PORT : Uri.parse(saved).getPort();
        final int fport = savedPort > 0 ? savedPort : DEFAULT_PORT;
        List<String> hosts = candidateHosts();
        if (hosts.isEmpty()) return null;

        ExecutorService ex = Executors.newFixedThreadPool(64);
        try {
            CompletionService<String> cs = new ExecutorCompletionService<>(ex);
            for (final String h : hosts) {
                cs.submit(() -> {
                    String u = "http://" + h + ":" + fport + "/";
                    if (probe(u)) return u;
                    if (fport != DEFAULT_PORT) {
                        u = "http://" + h + ":" + DEFAULT_PORT + "/";
                        if (probe(u)) return u;
                    }
                    return null;
                });
            }
            for (int i = 0; i < hosts.size(); i++) {
                String r = cs.take().get();
                if (r != null) return r;
            }
        } catch (Exception ignored) {
        } finally {
            ex.shutdownNow();
        }
        return null;
    }

    private String findAdvertisedServer() {
        NsdManager nsd = (NsdManager) getSystemService(NSD_SERVICE);
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (nsd == null || wifi == null) return null;
        WifiManager.MulticastLock lock = wifi.createMulticastLock("MiniKnobsV-discovery");
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            public void onDiscoveryStarted(String type) { }
            public void onDiscoveryStopped(String type) { }
            public void onStartDiscoveryFailed(String type, int code) { done.countDown(); }
            public void onStopDiscoveryFailed(String type, int code) { }
            public void onServiceLost(NsdServiceInfo service) { }
            public void onServiceFound(NsdServiceInfo service) {
                if (!service.getServiceName().startsWith("MiniKnobsV")) return;
                nsd.resolveService(service, new NsdManager.ResolveListener() {
                    public void onResolveFailed(NsdServiceInfo info, int code) { }
                    public void onServiceResolved(NsdServiceInfo info) {
                        InetAddress host = info.getHost();
                        if (host instanceof Inet4Address) {
                            result.set("http://" + host.getHostAddress() + ":" + info.getPort() + "/");
                            done.countDown();
                        }
                    }
                });
            }
        };
        boolean started = false;
        try {
            lock.acquire();
            nsd.discoverServices("_http._tcp.", NsdManager.PROTOCOL_DNS_SD, listener);
            started = true;
            done.await(5, TimeUnit.SECONDS);
        } catch (Exception ignored) {
        } finally {
            if (started) try { nsd.stopServiceDiscovery(listener); } catch (Exception ignored) { }
            if (lock.isHeld()) lock.release();
        }
        return result.get();
    }

    /** Every other address on the /24 networks this phone is on (Wi-Fi, or its own hotspot). */
    private List<String> candidateHosts() {
        List<String> out = new ArrayList<>();
        try {
            if (wifiNet != null) {
                LinkProperties lp = cm.getLinkProperties(wifiNet);
                if (lp != null) for (LinkAddress la : lp.getLinkAddresses()) addSubnet(out, la.getAddress());
            }
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                String n = ni.getName();
                if (!ni.isUp() || ni.isLoopback() || n.startsWith("rmnet") || n.startsWith("ccmni")
                        || n.startsWith("tun") || n.startsWith("dummy")) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) addSubnet(out, a);
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    private static void addSubnet(List<String> out, InetAddress a) {
        if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) return;
        byte[] b = a.getAddress();
        int self = b[3] & 0xFF;
        String prefix = (b[0] & 0xFF) + "." + (b[1] & 0xFF) + "." + (b[2] & 0xFF) + ".";
        for (int i = 1; i < 255; i++) {
            String h = prefix + i;
            if (i != self && !out.contains(h)) out.add(h);
        }
    }

    /** True if the MiniKnobsV program answers at this base address ("http://host:port/"). */
    private static boolean probe(String base) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + ID_PATH).openConnection();
            c.setConnectTimeout(600);
            c.setReadTimeout(900);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()));
            String line = r.readLine();
            r.close();
            return line != null && line.contains("MiniKnobsV");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** "192.168.1.20" -> "http://192.168.1.20:3000/". Returns null if it isn't an address. */
    private static String normalize(String raw) {
        if (raw == null) return null;
        String t = raw.trim();
        if (t.isEmpty()) return null;
        if (!t.contains("://")) t = "http://" + t;
        Uri u = Uri.parse(t);
        String host = u.getHost();
        if (host == null || host.isEmpty()) return null;
        int port = u.getPort();
        if (port == -1) port = 3000;
        String scheme = "https".equals(u.getScheme()) ? "https" : "http";
        return scheme + "://" + host + ":" + port + "/";
    }

    /** Only the bundled connect screen may use this; the knob page served by your computer gets nothing. */
    public class Bridge {
        @JavascriptInterface
        public String saved() {
            return onConnectScreen ? (!incomingAddress.isEmpty() ? incomingAddress : prefs.getString(KEY_URL, "")) : "";
        }

        @JavascriptInterface
        public boolean connect(String raw) {
            if (!onConnectScreen) return false;
            final String url = normalize(raw);
            if (url == null) return false;
            prefs.edit().putString(KEY_URL, url).apply();
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    onConnectScreen = false;
                    web.loadUrl(url);
                }
            });
            return true;
        }

        @JavascriptInterface
        public void search() {
            if (!onConnectScreen) return;
            ui.post(() -> discover());
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (onConnectScreen) {
            super.onBackPressed();   // leave the app
            return;
        }
        // Edges of the screen are right next to the knobs, so a stray swipe must not kick you out.
        long now = SystemClock.uptimeMillis();
        if (now - lastBack < 1500) {
            showConnect(null);
        } else {
            lastBack = now;
            Toast.makeText(this, "Press back again to change server", Toast.LENGTH_SHORT).show();
        }
    }

    @SuppressWarnings("deprecation")
    private void goImmersive() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    @Override
    protected void onResume() {
        super.onResume();
        goImmersive();
        web.onResume();
        resumed = true;
        bindToWifi();
    }

    @Override
    protected void onPause() {
        resumed = false;
        web.onPause();
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) goImmersive();
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        web.destroy();
        super.onDestroy();
    }
}
