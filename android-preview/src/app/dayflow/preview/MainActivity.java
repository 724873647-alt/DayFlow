package app.dayflow.preview;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.PackageInfo;
import android.provider.Settings;
import android.text.InputType;
import android.text.TextUtils;
import android.view.HapticFeedbackConstants;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.Toast;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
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
import android.widget.ScrollView;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private FrameLayout root;
    private WebView web;
    private FrameLayout content;
    private Endpoint endpoint;
    private TextView title;
    private Button devices;
    private boolean openInbox;
    private PackageInfo installed;
    private boolean personal;
    private int generation;
    private AlertDialog options;
    private static final String NOTIFY="android.permission.POST_NOTIFICATIONS";
    private ProgressBar progress;
    private View disconnected;
    private boolean failed;
    private final Runnable timeout = () -> showReconnect();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            installed=getPackageManager().getPackageInfo(getPackageName(),0);
        } catch(PackageManager.NameNotFoundException impossible) {
            throw new IllegalStateException(impossible);
        }
        personal="app.dayflow.personal".equals(getPackageName());
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.surface));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        endpoint=Endpoint.saved(ReminderJob.prefs(this).getString(Endpoint.KEY,Endpoint.USB));
        openInbox=ReminderJob.OPEN.equals(getIntent().getAction());
        LinearLayout shell=new LinearLayout(this);
        shell.setOrientation(LinearLayout.VERTICAL);
        root.addView(shell,new FrameLayout.LayoutParams(-1,-1));
        LinearLayout top=new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(16),0,dp(4),0);
        title=line("",14,R.color.secondary,true);
        title.setPadding(0,0,dp(8),0);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        top.addView(title,new LinearLayout.LayoutParams(0,-2,1));
        devices=action("设备设置",this::deviceSettings);
        top.addView(devices);
        shell.addView(top,new LinearLayout.LayoutParams(-1,-2));
        content=new FrameLayout(this);
        shell.addView(content,new LinearLayout.LayoutParams(-1,0,1));
        web = new WebView(this);
        content.addView(web, new FrameLayout.LayoutParams(-1, -1));
        progress = new ProgressBar(this);
        content.addView(progress, new FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER));
        disconnected = reconnectPanel();
        content.addView(disconnected, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        configureWeb();
        connect();
    }

    private void feedback(View target){
        if(ReminderJob.prefs(this).getBoolean("haptic",false))
            target.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
    }

    private Button action(String name,Runnable callback){
        Button b=new Button(this);
        b.setMinHeight(dp(48));
        b.setAllCaps(false);
        b.setText(name);
        b.setTextSize(15);
        b.setTextColor(getColor(R.color.ink));
        b.setOnClickListener(v->{feedback(v);callback.run();});
        return b;
    }

    private void tell(String message){
        Toast.makeText(this,message,Toast.LENGTH_LONG).show();
    }

    private void loadCurrent(){
        web.loadUrl(endpoint.origin+"/");
    }

    private void launchInbox(){
        openInbox=false;
        web.evaluateJavascript("(()=>{if(document.querySelector('dialog[open]'))return false;"
            +"if(location.hash==='#/inbox')window.dispatchEvent(new Event('dayflow-inbox'));"
            +"else location.hash='#/inbox';return true;})()", result->{
                if("false".equals(result))tell("请先完成当前编辑，再到更多查看通知中心。");
            });
    }

    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        if(ReminderJob.OPEN.equals(intent.getAction())){
            openInbox=true;
            if(!failed && web.getVisibility()==View.VISIBLE)launchInbox();
        }
    }

    private void probe(Endpoint site,int request,Runnable success,Runnable failure){
        new Thread(()->{
            boolean ok=false;
            try{PrivateApi.preflight(site);ok=true;}
            catch(Exception unavailable){ /* Do not expose host, cookies or certificate details. */ }
            Runnable done=ok?success:failure;
            runOnUiThread(()->{
                if(!isDestroyed() && !isFinishing() && (request==-1 || generation==request))done.run();
            });
        },"dayflow-preflight").start();
    }

    private void switchTo(Endpoint site){
        if(site.origin.equals(endpoint.origin)){options.dismiss();if(failed)connect();return;}
        new AlertDialog.Builder(this).setTitle("切换连接？")
            .setMessage("页面内未保存的内容会丢失。切换后停用本机每日摘要，两个服务的数据不会互相复制。")
            .setNegativeButton("取消",null).setPositiveButton("切换",(dialog,which)->{
                generation++;
                options.dismiss();
                ReminderJob.cancel(this,ReminderJob.DAILY);
                openInbox=false;
                endpoint=site;
                ReminderJob.prefs(this).edit().putString(Endpoint.KEY,endpoint.origin).apply();
                content.removeView(web);
                web.destroy();
                web=new WebView(this);
                content.addView(web,0,new FrameLayout.LayoutParams(-1,-1));
                configureWeb();
                content.removeView(disconnected);
                disconnected=reconnectPanel();
                content.addView(disconnected,new FrameLayout.LayoutParams(-1,-1));
                connect();
            }).show();
    }

    private void deviceSettings(){
        ScrollView scroll=new ScrollView(this);
        LinearLayout box=new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20),dp(16),dp(20),dp(10));
        scroll.addView(box);
        box.addView(line((personal?"个人版 ":"预览版 ")+installed.versionName
            +"  ·  版本号 "+installed.getLongVersionCode(),14,R.color.secondary,false));
        box.addView(line(endpoint.usb?"当前使用 USB 验收":endpoint.origin,15,R.color.secondary,true));
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("设备设置").setView(scroll)
                .setNegativeButton("关闭",null).create();
        options=dialog;
        EditText url=new EditText(this);
        url.setHint("https://电脑私网地址:端口");
        url.setContentDescription("私网 HTTPS 地址");
        url.setSingleLine(true);
        url.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        url.setTextColor(getColor(R.color.ink));
        url.setHintTextColor(getColor(R.color.secondary));
        url.setTextSize(14);
        if(!endpoint.usb)url.setText(endpoint.origin);
        box.addView(url);
        TextView status=line("请使用电脑私网服务显示的完整 HTTPS 地址。",14,R.color.secondary,false);
        box.addView(status);
        Button verify=action("验证私网连接",()->{});
        verify.setOnClickListener(v->{
            feedback(v);
            Endpoint site;
            try{site=Endpoint.privateSite(url.getText().toString());}
            catch(IllegalArgumentException bad){
                status.setText("地址无效。请填写 HTTPS 地址，不要添加路径或密码。");return;
            }
            status.setText("正在核对地址、证书与服务…");
            v.setEnabled(false);
            url.setEnabled(false);
            // This check belongs to the dialog, even if a pending page load times out.
            probe(site,-1,()->{
                if(!dialog.isShowing())return;
                v.setEnabled(true);url.setEnabled(true);
                status.setText("私网服务验证通过");
                switchTo(site);
            },()->{
                if(!dialog.isShowing())return;
                v.setEnabled(true);url.setEnabled(true);
                status.setText("验证未通过。请检查同一私网、地址、证书信任和服务是否运行。");
            });
        });
        box.addView(verify);
        if(!endpoint.usb)box.addView(action("切回 USB 验收",()->switchTo(Endpoint.saved(Endpoint.USB))));
        CheckBox haptic=new CheckBox(this);
        haptic.setText("设备操作触觉反馈");
        haptic.setTextColor(getColor(R.color.ink));
        haptic.setMinHeight(dp(48));
        haptic.setChecked(ReminderJob.prefs(this).getBoolean("haptic",false));
        haptic.setOnCheckedChangeListener((view,checked)->{
            ReminderJob.prefs(this).edit().putBoolean("haptic",checked).apply();feedback(view);
        });
        box.addView(haptic);
        box.addView(line("手机通知",17,R.color.ink,true));
        if(endpoint.usb)box.addView(line("USB 模式仅支持本机测试。连接私网后可启用每日摘要。",14,R.color.secondary,false));
        else{
            box.addView(line("先登录并在更多中选择提醒类别。每隔约半小时核对一次，系统可能延后，退出登录后不再投递。",14,R.color.secondary,false));
            box.addView(notificationAction(ReminderJob.DAILY,"开启每日摘要","停用每日摘要"));
        }
        box.addView(notificationAction(ReminderJob.TEST,"稍后发送一条测试通知","取消测试通知"));
        box.addView(action("系统通知设置",()->{
            dialog.dismiss();
            try {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()));
            } catch(ActivityNotFoundException unavailable) {
                tell("请在系统设置中找到 "+getTitle()+"，打开通知管理。");
            }
        }));
        dialog.show();
    }

    private Button notificationAction(int id,String enable,String disable){
        return action(ReminderJob.pending(this,id)?disable:enable,()->{
            options.dismiss();
            if(ReminderJob.pending(this,id)){
                ReminderJob.cancel(this,id);
                tell("已取消");return;
            }
            if(id==ReminderJob.DAILY && ReminderJob.session(endpoint)==null){
                tell("请先登录私网服务");return;
            }
            if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(NOTIFY)!=PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{NOTIFY},id);
            else schedule(id);
        });
    }

    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code!=ReminderJob.TEST && code!=ReminderJob.DAILY)return;
        if(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)schedule(code);
        else tell("未开启通知，可在设备设置中重新授权。");
    }

    private void schedule(int id){
        if(!ReminderJob.schedule(this,id,endpoint))tell("请检查系统通知设置和后台权限。");
        else tell(id==ReminderJob.TEST?"已安排本机测试，约 15 秒后由系统调度。":"已开启每日摘要");
    }

    private void configureWeb() {
        Endpoint trusted=endpoint;
        WebSettings settings = web.getSettings();
        // This marker is only a display hint for the connected UI, never an auth credential.
        settings.setUserAgentString(settings.getUserAgentString()+" DayFlowAndroid/"
            +(personal?"personal":"preview")+"/"+installed.getLongVersionCode()+"/"+installed.versionName);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !trusted.accepts(request.getUrl().toString());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (trusted.accepts(request.getUrl().toString())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (view==web && req.isForMainFrame()) {
                    if(trusted.usb)android.util.Log.w("DayFlow","USB page load failed: "+error.getErrorCode());
                    showReconnect();
                }
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse response) {
                if (view==web && req.isForMainFrame()) showReconnect();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (view!=web || failed || isDestroyed() || !trusted.accepts(url)) return;
                root.removeCallbacks(timeout);
                progress.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
                if(openInbox)launchInbox();
            }
        });
    }

    private void connect() {
        failed = false;
        disconnected.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        web.setVisibility(View.INVISIBLE);
        root.removeCallbacks(timeout);
        root.postDelayed(timeout, 15000);
        title.setText(endpoint.usb?"DayFlow  ·  USB 验收":endpoint.host);
        int request=++generation;
        if(endpoint.usb)loadCurrent();
        else probe(endpoint,request,this::loadCurrent,this::showReconnect);
    }

    private void showReconnect() {
        if (isDestroyed() || failed) return;
        failed = true;
        generation++;
        root.removeCallbacks(timeout);
        web.stopLoading();
        web.setVisibility(View.INVISIBLE);
        progress.setVisibility(View.GONE);
        disconnected.setVisibility(View.VISIBLE);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView line(String message, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(message);
        view.setTextSize(size);
        view.setTextColor(getColor(color));
        if (bold) view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setPadding(0, 0, 0, dp(14));
        view.setLineSpacing(dp(3), 1f);
        return view;
    }

    private View reconnectPanel() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(26), dp(24), dp(26), dp(24));
        if(endpoint.usb){
            box.addView(line(getTitle()+"  ·  USB", 15, R.color.secondary, true));
            box.addView(line("连接电脑上的 DayFlow", 24, R.color.ink, true));
            box.addView(line("请用数据线连接电脑，并确认电脑的验收窗口显示“USB 已连接”。", 16, R.color.secondary, false));
            box.addView(line("窗口已关闭时，在项目目录重新运行 npm.cmd run acceptance:preview，然后使用新的临时口令。", 15, R.color.secondary, false));
        }else{
            box.addView(line("无法连接私网服务",24,R.color.ink,true));
            box.addView(line("请检查电脑上的 DayFlow 是否在运行、手机是否已连接同一私网，以及证书是否受信任。",16,R.color.secondary,false));
            box.addView(line("可在顶部设备设置中更换地址或切回 USB。",15,R.color.secondary,false));
        }
        Button retry = new Button(this);
        retry.setText("重新连接");
        retry.setTextColor(Color.WHITE);
        retry.setMinHeight(dp(52));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(getColor(R.color.brand));
        shape.setCornerRadius(dp(14));
        retry.setBackground(shape);
        retry.setOnClickListener(v -> {feedback(v);connect();});
        box.addView(retry, new LinearLayout.LayoutParams(-1, -2));
        scroll.addView(box);
        return scroll;
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        root.setBackgroundColor(getColor(R.color.surface));
        title.setTextColor(getColor(R.color.secondary));
        devices.setTextColor(getColor(R.color.ink));
        content.removeView(disconnected);
        disconnected = reconnectPanel();
        disconnected.setVisibility(failed ? View.VISIBLE : View.GONE);
        content.addView(disconnected, new FrameLayout.LayoutParams(-1,-1));
        root.requestApplyInsets();
    }

    @Override public void onBackPressed() {
        navigateBack();
    }

    private void navigateBack() {
        if (failed || !endpoint.accepts(web.getUrl())) {
            moveTaskToBack(true);
            return;
        }
        // Dispatch the same cancel event handled by WorkspaceDialog. Never bypass a
        // pending save by unconditionally closing a dialog.
        web.evaluateJavascript("(()=>{const a=document.querySelectorAll('dialog[open]');"
            + "if(!a.length){const back=document.querySelector('.project-back');"
            + "if(back&&back.getClientRects().length){back.click();return true;}return false;}"
            + "a[a.length-1].dispatchEvent(new Event('cancel',{cancelable:true}));return true;})()", handled -> {
            if (isDestroyed() || "true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }

    @Override protected void onPause() {
        web.onPause();
        // Preserve cookies with an explicit expiry. Do not extend short-lived sessions.
        if(!endpoint.usb)CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override protected void onDestroy() {
        root.removeCallbacks(timeout);
        generation++;
        if(options!=null)options.dismiss();
        content.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
