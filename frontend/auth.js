const configuredApi=import.meta.env?.VITE_API_URL;
const configuredAdmin=import.meta.env?.VITE_ADMIN_URL;
const localStaticServer=['localhost','127.0.0.1'].includes(location.hostname)&&['5500','5501'].includes(location.port);
const API=(configuredApi||(localStaticServer?`${location.protocol}//${location.hostname}:4000/api`:'http://localhost:4000/api')).replace(/\/$/,'');
const root=document.querySelector('#root');
const pagePath=file=>`${location.pathname.startsWith('/frontend/')?'/frontend/':'/'}${file}`;
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cartCount=()=>{try{return Object.values(JSON.parse(localStorage.getItem('eynk-cart')||'{}')).reduce((total,quantity)=>total+Number(quantity||0),0);}catch{return 0;}};

root.innerHTML=`<div class="announcement"><span>THE LITTLE THINGS MAKE THE LOVELIEST BAKES</span><span class="announcement-right">Free delivery on orders over KES 10,000 <span>✳</span></span></div><header class="site-header"><a class="brand" href="${pagePath('index.html')}"><span class="brand-mark">e<span>✳</span></span><span class="brand-name">eynb<span>store</span><small>BAKE SOMETHING LOVELY</small></span></a><nav class="main-nav"><a class="nav-link" href="${pagePath('index.html')}">Home</a><a class="nav-link" href="${pagePath('index.html')}#collection">Products</a><a class="nav-link" href="${pagePath('index.html')}?category=Equipment#collection">Equipment</a><a class="nav-link" href="${pagePath('index.html')}?category=Bakeware#collection">Bakeware</a></nav><div class="header-actions"><a class="icon-button account-access" href="${pagePath('sign-in.html')}">Account</a><button class="cart-button" type="button" id="client-cart">Bag <i>${cartCount()}</i></button></div></header><main class="auth-page container"><section class="auth-intro"><span class="eyebrow">WELCOME TO EYNB STORE</span><h1>Your baking<br><em>starts here.</em></h1><p>Sign in to keep your details close, or choose the store team workspace to manage products and orders.</p><div class="auth-flower">✳</div></section><section class="auth-card"><div class="auth-role-switch" role="tablist" aria-label="Choose account type"><button class="auth-role active" role="tab" aria-selected="true" data-role="client">Client</button><button class="auth-role" role="tab" aria-selected="false" data-role="store">Store team</button></div><div id="auth-content"></div></section></main><div class="app-toast" role="status"></div>`;

document.querySelector('#client-cart').addEventListener('click',()=>{location.href=pagePath('cart.html');});
window.addEventListener('storage',event=>{if(event.key==='eynk-cart')document.querySelector('#client-cart i').textContent=cartCount();});

const content=document.querySelector('#auth-content');
let selectedRole='customer';
const roleSwitch=document.querySelector('.auth-role-switch');
roleSwitch.setAttribute('aria-label','Choose your role');
roleSwitch.innerHTML='<button class="auth-role active" type="button" role="tab" aria-selected="true" data-role="customer">Customer</button><button class="auth-role" type="button" role="tab" aria-selected="false" data-role="staff">Staff</button><button class="auth-role" type="button" role="tab" aria-selected="false" data-role="manager">Manager</button><button class="auth-role" type="button" role="tab" aria-selected="false" data-role="owner">Owner</button>';
let clientMode=document.body.dataset.page==='register'||new URLSearchParams(location.search).get('mode')==='register'?'register':'login';
function renderClient(){
 content.innerHTML=`<span class="eyebrow">CLIENT ACCOUNT</span><h2>${clientMode==='login'?'Welcome back':'Create your account'}</h2><p class="auth-help">${clientMode==='login'?'Sign in to save your details for a smoother checkout.':'Join us to keep your delivery details ready for your next order.'}</p><form class="auth-form" id="client-form">${clientMode==='register'?`<label>Full name<input class="form-control" name="name" autocomplete="name" required></label>`:''}<label>Email address<input class="form-control" name="email" type="email" autocomplete="email" required></label>${clientMode==='register'?`<label>Phone number<input class="form-control" name="phone" autocomplete="tel" required></label>`:''}<label>Password<input class="form-control" name="password" type="password" minlength="8" autocomplete="${clientMode==='login'?'current-password':'new-password'}" required><small>${clientMode==='register'?'Use at least 8 characters.':''}</small></label><button class="button button-dark auth-submit">${clientMode==='login'?'Sign in':'Create client account'} <span>→</span></button></form>${clientMode==='login'?`<p><a href="${pagePath('forgot-password.html')}">Forgot password?</a></p>`:''}<p class="auth-toggle">${clientMode==='login'?`New to Eynb Store? <button data-client-mode="register">Create an account</button>`:`Already have an account? <button data-client-mode="login">Sign in</button>`}</p>`;
 document.querySelector('#client-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,submit=form.querySelector('button[type=submit],button:not([type])');submit.disabled=true;submit.textContent=clientMode==='login'?'Signing in…':'Creating account…';const payload=Object.fromEntries(new FormData(form));const endpoint=clientMode==='login'?'login':'register';try{const response=await fetch(`${API}/accounts/${endpoint}/`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await response.json();if(!response.ok)throw Error(result.error||'Could not sign in.');sessionStorage.setItem('eynb-client-token',result.token);localStorage.setItem('eynb-customer-profile',JSON.stringify({name:result.name,email:result.email,phone:result.phone}));const next=new URLSearchParams(location.search).get('next');location.href=pagePath(next==='checkout'?'checkout.html':'index.html');}catch(error){showError(error.message);submit.disabled=false;submit.textContent=clientMode==='login'?'Sign in →':'Create client account →';}});
 const toggle=document.querySelector('[data-client-mode]');toggle?.addEventListener('click',()=>{clientMode=toggle.dataset.clientMode;renderClient();});
}
function renderStore(){
 const roleLabel=selectedRole.charAt(0).toUpperCase()+selectedRole.slice(1);
 content.innerHTML=`<span class="eyebrow">${roleLabel.toUpperCase()} ACCOUNT</span><h2>${roleLabel} sign in</h2><p class="auth-help">Use the ${selectedRole} email and password provided by the store owner.</p><form class="auth-form" id="store-form"><label>Work email<input class="form-control" name="email" type="email" autocomplete="username" required></label><label>Password<input class="form-control" name="password" type="password" autocomplete="current-password" required></label><button class="button button-dark auth-submit">Continue as ${selectedRole} <span>→</span></button></form><p class="auth-security">Access is verified against the role assigned to your account.</p>`;
 document.querySelector('#store-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,payload=Object.fromEntries(new FormData(form)),submit=form.querySelector('button');
  submit.disabled=true;
  submit.textContent='Checking access…';
  try{
   const response=await fetch(`${API}/accounts/login/`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Could not verify store access.');
   if(result.role!==selectedRole)throw Error(`This account is assigned the ${result.role==='client'?'customer':result.role} role.`);
   sessionStorage.setItem('eynb-store-token',result.token);
   sessionStorage.setItem('eynb-store-role',result.role);
   if(result.mustChangePassword){renderPasswordChange(result.token,result.name);return;}
   location.href=configuredAdmin||pagePath('dashboard.html');
  }catch(error){
   showError(error.message);
   submit.disabled=false;
   submit.textContent=`Continue as ${selectedRole} →`;
  }
 });
}
function renderPasswordChange(token,name){content.innerHTML=`<span class="eyebrow">FIRST SIGN IN</span><h2>Choose your password</h2><p class="auth-help">Welcome, ${escapeHTML(name)}. Set a new password before continuing.</p><form id="first-password" class="auth-form"><label>New password<input class="form-control" name="password" type="password" minlength="8" required></label><label>Repeat password<input class="form-control" name="confirm" type="password" minlength="8" required></label><button class="button button-dark auth-submit">Save password</button></form>`;document.querySelector('#first-password').addEventListener('submit',async event=>{event.preventDefault();const data=Object.fromEntries(new FormData(event.currentTarget));if(data.password!==data.confirm)return showError('Passwords do not match.');const response=await fetch(`${API}/accounts/me/`,{method:'PATCH',headers:{Authorization:`Token ${token}`,'Content-Type':'application/json'},body:JSON.stringify({password:data.password})});const result=await response.json();if(!response.ok)return showError(result.error||'Could not update password.');sessionStorage.setItem('eynb-store-token',result.token);location.href=configuredAdmin||pagePath('dashboard.html');});}
function showError(message){const status=document.querySelector('.app-toast');status.textContent=message;status.classList.add('visible');setTimeout(()=>status.classList.remove('visible'),3500);}
document.querySelectorAll('[data-role]').forEach(button=>button.addEventListener('click',()=>{
 document.querySelectorAll('[data-role]').forEach(item=>{
  const active=item===button;
  item.classList.toggle('active',active);
  item.setAttribute('aria-selected',String(active));
 });
 selectedRole=button.dataset.role;
 clientMode=selectedRole==='customer'&&(document.body.dataset.page==='register'||new URLSearchParams(location.search).get('mode')==='register')?'register':'login';
 if(selectedRole==='customer')renderClient();else renderStore();
}));
const requestedRole=new URLSearchParams(location.search).get('role');
selectedRole=requestedRole==='store'?'staff':['customer','staff','manager','owner'].includes(requestedRole)?requestedRole:'customer';
const selectedTab=document.querySelector(`[data-role="${selectedRole}"]`);
if(selectedTab)selectedTab.click();else renderClient();
