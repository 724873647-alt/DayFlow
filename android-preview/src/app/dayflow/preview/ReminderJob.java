package app.dayflow.preview;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import org.json.JSONObject;

public final class ReminderJob extends JobService {
    static final int DAILY=401, TEST=402;
    static final String OPEN="app.dayflow.preview.OPEN_INBOX";
    private static final String CHANNEL="dayflow-digest";
    private static final String EXAMPLE="dayflow-example";
    private final Handler main=new Handler(Looper.getMainLooper());
    private JobParameters running;

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("dayflow-device",MODE_PRIVATE);
    }

    static boolean pending(Context c,int id){
        return c.getSystemService(JobScheduler.class).getPendingJob(id)!=null;
    }

    static void cancel(Context c,int id){
        c.getSystemService(JobScheduler.class).cancel(id);
        c.getSystemService(NotificationManager.class).cancel(id);
        if(id==DAILY)prefs(c).edit().remove("dailyOrigin").apply();
    }

    static boolean schedule(Context c,int id,Endpoint endpoint){
        if (id==DAILY && endpoint.usb) return false;
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        String channel=id==TEST?EXAMPLE:CHANNEL;
        manager.createNotificationChannel(new NotificationChannel(channel,id==TEST?"设备测试":"每日摘要",
            NotificationManager.IMPORTANCE_DEFAULT));
        if(!manager.areNotificationsEnabled()||manager.getNotificationChannel(channel).getImportance()==NotificationManager.IMPORTANCE_NONE)
            return false;
        JobInfo.Builder job=new JobInfo.Builder(id,new ComponentName(c,ReminderJob.class));
        if(id==TEST)job.setMinimumLatency(15000).setOverrideDeadline(60000);
        else job.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(30*60000L).setPersisted(true);
        if(c.getSystemService(JobScheduler.class).schedule(job.build())!=JobScheduler.RESULT_SUCCESS)return false;
        if(id==DAILY)prefs(c).edit().putString("dailyOrigin",endpoint.origin).apply();
        return true;
    }

    static String session(Endpoint endpoint){
        if(endpoint.usb)return null;
        String cookies=CookieManager.getInstance().getCookie(endpoint.origin+"/");
        if(cookies!=null)for(String pair:cookies.split(";")){
            String value=pair.trim();
            if(value.matches("__Host-dayflow=[0-9a-f]{64}"))return value;
        }
        return null;
    }

    @Override public boolean onStartJob(JobParameters params){
        if(params.getJobId()==TEST){
            post(TEST,"本机通知测试成功。此消息不含任务内容。");
            return false;
        }
        SharedPreferences store=prefs(this);
        String origin=store.getString(Endpoint.KEY,Endpoint.USB);
        if(!origin.equals(store.getString("dailyOrigin",null)))return false;
        Endpoint endpoint=Endpoint.saved(origin);
        String cookie=session(endpoint);
        if(cookie==null)return false;
        running=params;
        new Thread(()->{
            JSONObject response=null;
            try { response=PrivateApi.digest(endpoint,cookie); }
            catch(Exception unavailable){ /* Next periodic run retries with fresh account state. */ }
            JSONObject result=response;
            main.post(()->{
                if(running!=params)return;
                running=null;
                try{
                    if(result==null || !origin.equals(store.getString("dailyOrigin",null))
                        || !origin.equals(store.getString(Endpoint.KEY,null)) || !cookie.equals(session(endpoint)))return;
                    String day=result.optString("day","");
                    String key="sent:"+origin;
                    String history=store.getString(key,"");
                    if(!Endpoint.shouldPost(day,result.optBoolean("ready"),result.optInt("count"),history))return;
                    if(post(DAILY,"有待处理的事项，轻触查看通知中心。")){
                        String previous=history.length()>320?history.substring(history.indexOf(',')+1):history;
                        store.edit().putString(key,previous.isEmpty()?day:previous+","+day).apply();
                    }
                }finally{jobFinished(params,false);}
            });
        },"dayflow-reminders").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params){
        if(running==params)running=null;
        return false;
    }

    private boolean post(int id,String message){
        NotificationManager manager=getSystemService(NotificationManager.class);
        String channel=id==TEST?EXAMPLE:CHANNEL;
        NotificationChannel current=manager.getNotificationChannel(channel);
        if(!manager.areNotificationsEnabled()||current==null||current.getImportance()==NotificationManager.IMPORTANCE_NONE)return false;
        Intent intent=new Intent(this,MainActivity.class).setAction(OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open=PendingIntent.getActivity(this,id,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification=new Notification.Builder(this,channel).setSmallIcon(R.drawable.status)
            .setContentTitle(id==TEST?"DayFlow · 通知测试":"DayFlow · 每日摘要")
            .setContentText(message).setContentIntent(open).setAutoCancel(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).build();
        try{manager.notify(id,notification);return true;}
        catch(SecurityException denied){return false;}
    }
}
