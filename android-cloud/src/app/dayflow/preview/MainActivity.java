package app.dayflow.preview;

import android.app.Activity;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.util.Collections;

// The beta package has a single publisher-selected HTTPS origin. No address field,
// JavaScript bridge, private-network mode or notification permissions.
public final class MainActivity extends Activity {
    private FrameLayout root;
    private LinearLayout error;
    private WebView web;
    private ProgressBar wait;
    private URI service;
    private final Runnable timeout=()->failed();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        service=URI.create(getString(R.string.cloud_origin));
        root=new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.surface));
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view,insets)->{
                Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        wait=new ProgressBar(this);
        root.addView(wait,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        error=new LinearLayout(this);
        error.setOrientation(LinearLayout.VERTICAL);
        error.setGravity(Gravity.CENTER);
        int gap=(int)(24*getResources().getDisplayMetrics().density);
        error.setPadding(gap,gap,gap,gap);
        TextView message=new TextView(this);
        message.setText(getTitle()+"\n暂时无法连接，请检查网络后重试。");
        message.setGravity(Gravity.CENTER);
        message.setTextSize(17);
        message.setTextColor(getColor(R.color.ink));
        message.setPadding(0,0,0,gap);
        error.addView(message);
        Button retry=new Button(this);
        retry.setText("重新连接");
        retry.setTextColor(getColor(R.color.ink));
        retry.setOnClickListener(v->connect());
        error.addView(retry);
        root.addView(error,new FrameLayout.LayoutParams(-1,-1));
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
        connect();
    }

    private boolean accepts(String raw){
        try{
            URI url=URI.create(raw);
            return "https".equals(url.getScheme()) && service.getRawAuthority().equals(url.getRawAuthority())
                && service.getHost().equals(url.getHost()) && url.getRawUserInfo()==null;
        }catch(Exception invalid){return false;}
    }
    private void connect(){
        root.removeCallbacks(timeout);
        if(web!=null){root.removeView(web);web.destroy();}
        error.setVisibility(View.GONE);
        wait.setVisibility(View.VISIBLE);
        web=new WebView(this);
        web.setVisibility(View.INVISIBLE);
        root.addView(web,0,new FrameLayout.LayoutParams(-1,-1));
        WebSettings settings=web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString()+" DayFlowBeta/"+getString(R.string.cloud_region));
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){
                return !accepts(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
                if(accepts(req.getUrl().toString()))return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView w,WebResourceRequest req,WebResourceError e){
                if(w==web&&req.isForMainFrame())failed();
            }
            @Override public void onReceivedHttpError(WebView w,WebResourceRequest req,WebResourceResponse r){
                if(w==web&&req.isForMainFrame())failed();
            }
            @Override public void onPageFinished(WebView w,String url){
                if(w!=web||error.getVisibility()==View.VISIBLE||!accepts(url))return;
                root.removeCallbacks(timeout);
                wait.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
            }
        });
        root.postDelayed(timeout,20000);
        web.loadUrl(service.toString()+"/");
    }
    private void failed(){
        if(isDestroyed()||error.getVisibility()==View.VISIBLE)return;
        root.removeCallbacks(timeout);
        error.setVisibility(View.VISIBLE);
        wait.setVisibility(View.GONE);
        web.stopLoading();
        web.setVisibility(View.INVISIBLE);
    }
    @Override public void onBackPressed(){back();}
    private void back(){
        if(web.getVisibility()!=View.VISIBLE||!accepts(web.getUrl())){moveTaskToBack(true);return;}
        web.evaluateJavascript("(()=>{const a=document.querySelectorAll('dialog[open]');"
            +"if(a.length){a[a.length-1].dispatchEvent(new Event('cancel',{cancelable:true}));return true;}"
            +"const b=document.querySelector('.project-back');if(b&&b.getClientRects().length){b.click();return true;}return false;})()",
            result->{if(!isDestroyed()&&!"false".equals(result))return;
                if(!isDestroyed()){if(web.canGoBack())web.goBack();else moveTaskToBack(true);}});
    }
    @Override public void onPause(){web.onPause();CookieManager.getInstance().flush();super.onPause();}
    @Override public void onResume(){super.onResume();web.onResume();}
    @Override public void onDestroy(){root.removeCallbacks(timeout);root.removeView(web);web.destroy();super.onDestroy();}
}
