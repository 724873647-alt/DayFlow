package app.dayflow.preview;

import java.net.InetAddress;
import java.net.URI;
import java.util.Locale;

final class Endpoint {
    static final String USB = "http://127.0.0.1:5188";
    static final String KEY = "endpoint";
    final String origin;
    final String host;
    final boolean usb;

    private Endpoint(String origin) {
        this.origin = origin;
        host = URI.create(origin).getHost();
        usb = origin.equals(USB);
    }

    static Endpoint saved(String value) {
        return USB.equals(value) ? new Endpoint(USB) : privateSite(value);
    }

    // Only canonical ASCII hosts. Never accept a caller-supplied path or credentials.
    static Endpoint privateSite(String input) {
        String raw = input.trim().toLowerCase(Locale.ROOT);
        URI url = URI.create(raw);
        String host = url.getHost();
        int port = url.getPort();
        if (!"https".equals(url.getScheme()) || host == null || !host.matches("[a-z0-9.-]+")
                || host.endsWith(".") || host.equals("localhost") || port == 0 || port > 65535) {
            throw new IllegalArgumentException();
        }
        String exact = "https://" + host + (port == -1 ? "" : ":" + port);
        if (!raw.equals(exact) && !raw.equals(exact + "/")) throw new IllegalArgumentException();
        if (host.matches("[0-9.]+")) {
            String[] parts = host.split("\\.");
            if (parts.length != 4) throw new IllegalArgumentException();
            byte[] address = new byte[4];
            for (int i=0; i<4; i++) {
                int n = Integer.parseInt(parts[i]);
                if (n > 255 || !Integer.toString(n).equals(parts[i])) throw new IllegalArgumentException();
                address[i] = (byte)n;
            }
            if (!privateIp(address)) throw new IllegalArgumentException();
        }
        return new Endpoint(port == 443 ? "https://" + host : exact);
    }

    static boolean privateIp(byte[] bytes) {
        if (bytes.length != 4) return false;
        int a=bytes[0]&255, b=bytes[1]&255;
        return a==10 || (a==192 && b==168) || (a==172 && b>=16 && b<=31)
            || (a==100 && b>=64 && b<=127);
    }

    void checkNetwork() throws Exception {
        if (usb) return;
        InetAddress[] addresses=InetAddress.getAllByName(host);
        if (addresses.length==0) throw new IllegalStateException();
        for (InetAddress a:addresses) if (!privateIp(a.getAddress())) throw new IllegalStateException();
    }

    boolean accepts(String raw) {
        if (raw == null) return false;
        try {
            URI url = URI.create(raw);
            URI root = URI.create(origin);
            return root.getScheme().equals(url.getScheme()) && root.getRawAuthority().equals(url.getRawAuthority())
                && host.equals(url.getHost()) && url.getPort() == root.getPort();
        } catch (IllegalArgumentException invalid) { return false; }
    }

    static boolean shouldPost(String day, boolean ready, int count, String history) {
        return day.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") && ready && count>0
                && !(","+history+",").contains(","+day+",");
    }
}
