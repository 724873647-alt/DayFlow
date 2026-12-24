// Fixed for the lifetime of a cloud page. A different cookie in another tab must
// never switch the destination of pending edits on this page.
export function workspaceFetch(input:RequestInfo|URL, init?:RequestInit) {
  const account=document.documentElement.dataset.cloudAccount;
  if(!account)return window.fetch(input,init);
  const target=new URL(input instanceof Request?input.url:input,location.href);
  if(target.origin!==location.origin || !target.pathname.startsWith("/api/"))
    return Promise.reject(Error("请求超出当前服务范围"));
  const headers=new Headers(init?.headers ?? (input instanceof Request?input.headers:undefined));
  headers.set("X-DayFlow-Account",account);
  return window.fetch(input,{...init,headers,redirect:"error"});
}
