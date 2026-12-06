import { settleSession } from "./prefetch";
import { PRIVACY_VERSION } from "./privacy";
import type { ApiErrorDetail, CurrentUserResponse } from "./api-types";
export class ApiError extends Error { readonly status: number; readonly code: string; readonly fileName?: string; constructor(status:number, detail:ApiErrorDetail){ super(detail.message); this.name="ApiError"; this.status=status; this.code=detail.code; this.fileName=detail.fileName; } }
async function parseResponse<T>(response:Response):Promise<T>{ if(!response.ok){const body=await response.json().catch(()=>null) as {error?:ApiErrorDetail}|null; throw new ApiError(response.status,body?.error??{code:"REQUEST_FAILED",message:"The request could not be completed."});} return response.json() as Promise<T>; }
async function request<T>(path:string,init?:RequestInit):Promise<T>{ return parseResponse<T>(await fetch(path,{...init,credentials:"same-origin"})); }
export async function getCurrentUser():Promise<CurrentUserResponse>{ return request("/api/v1/auth/me"); }
export function googleLoginUrl(continueToken?:string):string{ const query=new URLSearchParams({consent:PRIVACY_VERSION}); if(continueToken) query.set("continue",continueToken); return `/api/v1/auth/login?${query}`; }
export function startGoogleLogin(continueToken?:string):void{ window.location.assign(googleLoginUrl(continueToken)); }
export async function acceptPrivacy():Promise<CurrentUserResponse>{ return request("/api/v1/auth/privacy/accept",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({version:PRIVACY_VERSION})}); }
export async function deleteAccount(confirmEmail:string):Promise<void>{ const response=await fetch("/api/v1/auth/account",{method:"DELETE",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({confirmEmail})}); settleSession(null); if(!response.ok) await parseResponse<never>(response); }
export async function logout():Promise<void>{ const response=await fetch("/api/v1/auth/logout",{method:"POST",credentials:"same-origin"}); settleSession(null); if(!response.ok) await parseResponse<never>(response); }
