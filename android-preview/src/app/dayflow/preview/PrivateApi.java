package app.dayflow.preview;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class PrivateApi {
    static void preflight(Endpoint endpoint) throws Exception {
        JSONObject session = read(endpoint, "/api/auth/session", null);
        if (!"private".equals(session.optString("mode")) || !session.has("authenticated"))
            throw new IllegalStateException();
    }

    static JSONObject digest(Endpoint endpoint, String cookie) throws Exception {
        return read(endpoint, "/api/reminders?summary=1", cookie);
    }

    private static JSONObject read(Endpoint endpoint, String path, String cookie) throws Exception {
        if (endpoint.usb) throw new IllegalArgumentException();
        endpoint.checkNetwork();
        HttpsURLConnection request=(HttpsURLConnection)new URL(endpoint.origin+path).openConnection();
        request.setConnectTimeout(6000);
        request.setReadTimeout(6000);
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        if (cookie != null) request.setRequestProperty("Cookie", cookie);
        try {
            if (request.getResponseCode()!=200) throw new IllegalStateException();
            try(InputStream input=request.getInputStream()) {
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                byte[] chunk=new byte[512];
                int n;
                while ((n=input.read(chunk))!=-1) {
                    if (bytes.size()+n>4096) throw new IllegalStateException();
                    bytes.write(chunk,0,n);
                }
                return new JSONObject(bytes.toString("UTF-8"));
            }
        } finally { request.disconnect(); }
    }
}
