package app.dayflow.preview;

public class UsbOriginTest {
    public static void main(String[] args) {
        for (String path : new String[] {"", "#/today", "#/goals", "api/tasks?a=b", "assets/app.js"}) {
            if (!UsbOrigin.accepts(UsbOrigin.HOME + path)) throw new AssertionError(path);
        }
        for (String url : new String[] {null, "", "//127.0.0.1:5188/", "http://localhost:5188/",
                "http://127.0.0.1/", "http://127.0.0.1:5189/", "http://127.0.0.1.example:5188/",
                "http://127.0.0.1:5188@example.test/", "http://me@127.0.0.1:5188/",
                "https://127.0.0.1:5188/", "file:///test", "content://test", "javascript:void(0)",
                "http://127.0.0.1:5188\\@example.test/", "https://example.test/"}) {
            if (UsbOrigin.accepts(url)) throw new AssertionError(url);
        }
        System.out.println("USB navigation policy passed");
    }
}
