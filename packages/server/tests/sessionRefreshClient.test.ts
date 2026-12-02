import { beforeEach, expect, it, vi } from 'vitest';
const storage=()=>{const data=new Map<string,string>();return {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)}};
const account={id:'session-test',username:'tester',email:null,role:'USER' as const};
const response=(status:number,body:unknown)=>({status,ok:status>=200&&status<300,json:async()=>body});
const success={success:true,data:{accessToken:'renewed',rememberMe:true}};
function deferred<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve};}
beforeEach(()=>{vi.resetModules();vi.stubGlobal('localStorage',storage());vi.stubGlobal('sessionStorage',storage());vi.stubGlobal('window',{location:{href:'/monitoring'}});});
async function loggedIn(){const {useAuthStore}=await import('../../web/src/stores/authStore');useAuthStore.getState().setAuth(account,'expired',true);return useAuthStore;}
it.each(['network',500,429])('preserves saved login on temporary refresh failure %s',async failure=>{
 const auth=await loggedIn();const fetch=vi.fn().mockResolvedValueOnce(response(401,{success:false}));
 if(failure==='network')fetch.mockRejectedValueOnce(new TypeError('offline'));else fetch.mockResolvedValueOnce(response(failure as number,{success:false}));
 vi.stubGlobal('fetch',fetch);const {api}=await import('../../web/src/lib/api');const result=await api.get('/api/machines');
 expect(result.error?.code).toBe('SESSION_REFRESH_UNAVAILABLE');expect(auth.getState().isAuthenticated).toBe(true);expect(auth.getState().rememberMe).toBe(true);expect(window.location.href).toBe('/monitoring');
});
it('shares renewal between concurrent 401 requests and retries with the new token',async()=>{
 const auth=await loggedIn();let renew=0;vi.stubGlobal('fetch',vi.fn(async(url:string,init:any)=>{
  if(url.endsWith('/auth/refresh')){renew++;await new Promise(r=>setTimeout(r,15));return response(200,success);}
  return init.headers.Authorization==='Bearer renewed'?response(200,{success:true,data:[]}):response(401,{success:false});
 }));const {api}=await import('../../web/src/lib/api');const results=await Promise.all([api.get('/api/machines'),api.get('/api/templates')]);
 expect(renew).toBe(1);expect(results.every(r=>r.success)).toBe(true);expect(auth.getState().accessToken).toBe('renewed');
});
it('reuses the newer access token when an old request returns 401 late',async()=>{
 const auth=await loggedIn(),late=deferred<any>();const fetch=vi.fn().mockReturnValueOnce(late.promise).mockResolvedValueOnce(response(200,{success:true}));vi.stubGlobal('fetch',fetch);
 const {api}=await import('../../web/src/lib/api');const pending=api.get('/api/machines');auth.getState().setAccessToken('newer');late.resolve(response(401,{success:false}));await pending;
 expect(fetch).toHaveBeenCalledTimes(2);expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer newer');expect(auth.getState().isAuthenticated).toBe(true);
});
it('invalid credentials on public login do not refresh or destroy another session',async()=>{
 const auth=await loggedIn(),fetch=vi.fn().mockResolvedValue(response(401,{success:false,error:{code:'INVALID_CREDENTIALS'}}));vi.stubGlobal('fetch',fetch);
 const {authApi}=await import('../../web/src/lib/api');await authApi.login('wrong','wrong');expect(fetch).toHaveBeenCalledTimes(1);expect(auth.getState().isAuthenticated).toBe(true);
});
it.each([401,403])('logs out only on a confirmed rejected session (%s)',async status=>{
 const auth=await loggedIn();vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(response(401,{success:false})).mockResolvedValueOnce(response(status,{success:false,error:{code:status===403?'ACCOUNT_DISABLED':'SESSION_REVOKED'}})));
 const {api}=await import('../../web/src/lib/api');await api.get('/api/machines');expect(auth.getState().isAuthenticated).toBe(false);expect(window.location.href).toBe('/login');
});
it('does not let a late renewal overwrite logout or a new login',async()=>{
 const auth=await loggedIn(),late=deferred<any>();vi.stubGlobal('fetch',vi.fn().mockReturnValue(late.promise));const {refreshSession}=await import('../../web/src/lib/refreshSession');const pending=refreshSession();
 auth.getState().logout();auth.getState().setAuth({...account,id:'another-user'},'manual-login',true);late.resolve(response(200,success));expect((await pending).status).toBe('superseded');expect(auth.getState().accessToken).toBe('manual-login');
});
it('manual logout blocks cookie-only restoration even after reloading local state',async()=>{
 const auth=await loggedIn();auth.getState().logout();vi.resetModules();const fetch=vi.fn();vi.stubGlobal('fetch',fetch);const {restorePersistentSession}=await import('../../web/src/lib/restoreSession');expect(await restorePersistentSession()).toBeNull();expect(fetch).not.toHaveBeenCalled();
});
it('marks offline startup restoration as retryable without erasing saved preferences',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('offline')));const {restorePersistentSession,SessionRestoreUnavailable}=await import('../../web/src/lib/restoreSession');await expect(restorePersistentSession()).rejects.toBeInstanceOf(SessionRestoreUnavailable);
});
it('unifies concurrent startup and renewal requests',async()=>{
 const auth=await loggedIn(),fetch=vi.fn().mockResolvedValue(response(200,success));vi.stubGlobal('fetch',fetch);const {refreshSession}=await import('../../web/src/lib/refreshSession');const [renew,restore]=await Promise.all([refreshSession(),refreshSession('restore')]);expect(renew.status).toBe('ok');expect(restore.status).toBe('ok');expect(fetch).toHaveBeenCalledTimes(1);expect(auth.getState().accessToken).toBe('renewed');
});
