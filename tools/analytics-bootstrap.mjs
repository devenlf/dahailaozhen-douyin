// Runs before engine downloads so startup failures can be distinguished from in-game exits.
export function baiduBootstrap(siteId) {
  if (!/^[a-f0-9]{32}$/i.test(siteId)) throw new Error('BAIDU_TONGJI_ID must be a 32-character site ID')
  return `var _hmt=_hmt||[];(function(){
var sent={};
function report(action,label){try{if(sent[action])return;sent[action]=true;_hmt.push(['_trackEvent','lifecycle',action,label]);}catch(e){}}
report('document_start','web-mobile');
window.addEventListener('error',function(e){var target=e.target;if(target&&target!==window){var tag=String(target.tagName||'').toLowerCase();if(tag==='script')report('script_load_error','script');}else{report('runtime_error','javascript');}},true);
window.addEventListener('unhandledrejection',function(){report('unhandled_rejection','promise');});
var hm=document.createElement('script');hm.src='https://hm.baidu.com/hm.js?${siteId}';hm.async=true;
var s=document.getElementsByTagName('script')[0];if(s&&s.parentNode){s.parentNode.insertBefore(hm,s);}else{document.head.appendChild(hm);}
})();`
}
