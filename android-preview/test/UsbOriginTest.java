package app.dayflow.preview;

public class UsbOriginTest {
    public static void main(String[] args) {
        Endpoint usb=Endpoint.saved(Endpoint.USB);
        for (String path : new String[] {"", "#/today", "#/goals", "api/tasks?a=b", "assets/app.js"}) {
            if (!usb.accepts(Endpoint.USB + "/" + path)) throw new AssertionError(path);
        }
        for (String url : new String[] {null, "", "//127.0.0.1:5188/", "http://localhost:5188/",
                "http://127.0.0.1/", "http://127.0.0.1:5189/", "http://127.0.0.1.example:5188/",
                "http://127.0.0.1:5188@example.test/", "http://me@127.0.0.1:5188/",
                "https://127.0.0.1:5188/", "file:///test", "content://test", "javascript:void(0)",
                "http://127.0.0.1:5188\\@example.test/", "https://example.test/"}) {
            if (usb.accepts(url)) throw new AssertionError(url);
        }
        Endpoint trusted=Endpoint.privateSite("https://192.168.10.8:5189/");
        if(!trusted.accepts("https://192.168.10.8:5189/api/tasks") || trusted.accepts(Endpoint.USB)
                || trusted.accepts("https://192.168.10.8:5190/") || trusted.accepts("https://192.168.10.8:5189@other.test/"))
            throw new AssertionError();
        if(!Endpoint.privateSite("https://Dayflow.Example.test:443").origin.equals("https://dayflow.example.test"))
            throw new AssertionError();
        for(String bad:new String[]{"http://10.0.0.1","https://user:pass@10.0.0.1","https://192.168.1.1/app",
                "https://192.168.1.1?x=3","https://127.0.0.1","https://172.32.0.1","https://8.8.8.8",
                "https://100.128.0.1","https://010.0.0.1","https://10.1","https://10.1.2.3:0","https://10.1.2.3:90000"}) {
            try{ Endpoint.privateSite(bad); throw new AssertionError(bad); }
            catch(IllegalArgumentException expected){}
        }
        String day="2026-12-23",history="2026-12-22,2026-12-23";
        if(Endpoint.shouldPost(day,true,1,history) || Endpoint.shouldPost(day,false,1,"")
            || Endpoint.shouldPost(day,true,0,"") || !Endpoint.shouldPost("2026-12-24",true,1,history))
            throw new AssertionError();
        System.out.println("USB, private origin, quiet and duplicate checks passed");
    }
}
