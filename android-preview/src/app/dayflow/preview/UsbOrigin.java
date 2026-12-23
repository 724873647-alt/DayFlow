package app.dayflow.preview;

import java.net.URI;
import java.net.URISyntaxException;

final class UsbOrigin {
    static final String HOME = "http://127.0.0.1:5188/";
    private static final URI ROOT = URI.create(HOME);

    static boolean accepts(String raw) {
        if (raw == null) return false;
        try {
            URI url = new URI(raw);
            return ROOT.getScheme().equals(url.getScheme())
                && ROOT.getRawAuthority().equals(url.getRawAuthority())
                && ROOT.getHost().equals(url.getHost())
                && url.getPort() == ROOT.getPort();
        } catch (URISyntaxException invalid) {
            return false;
        }
    }

    private UsbOrigin() {}
}
