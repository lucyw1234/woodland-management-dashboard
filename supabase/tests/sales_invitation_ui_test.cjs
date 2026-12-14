const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'staff.js'),'utf8');
const html=fs.readFileSync(path.join(root,'staff.html'),'utf8');
class Element{
 constructor(tag,text){this.tag=tag;this.textContent=text||'';this.children=[];this.attributes={}}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items}
 setAttribute(k,v){this.attributes[k]=v}
 focus(){}
 select(){this.selected=true}
}
let copied='',fail=false;
const context=vm.createContext({element:(tag,text)=>new Element(tag,text),navigator:{clipboard:{writeText:async text=>{if(fail)throw Error('Unavailable');copied=text}}}});
vm.runInContext(source.slice(source.indexOf('const woodlandStaffLogin='),source.indexOf('async function loadSalesProfiles()')),context);
context.profile={display_name:'Test Sales',email:'test+sales@example.com'};
(async()=>{
 const message=vm.runInContext('salespersonInvitation(profile)',context);
 assert.match(message,/https:\/\/app.woodlandfurnitures.shop\/staff.html/);
 assert.match(message,/test\+sales@example.com/);
 assert.match(message,/Continue with Google/);
 assert.match(message,/Create staff login/);
 const controls=vm.runInContext('invitationControls(profile)',context);
 const [copy,mail,feedback]=controls.children;
 assert.equal(copy.textContent,'Copy invitation');
 assert.match(mail.href,/^mailto:test%2Bsales%40example.com\?/);
 assert.ok(decodeURIComponent(mail.href).includes(message));
 await copy.onclick();assert.equal(copied,message);assert.match(feedback.textContent,/Paste it into WhatsApp or email/);
 fail=true;await copy.onclick();assert.equal(feedback.children[1].value,message);assert.equal(feedback.children[1].readOnly,true);assert.equal(feedback.children[1].selected,true);
 assert.match(source,/if\(profile.active&&!profile.linked\)card.append\(invitationControls\(profile\)\)/);
 assert.match(source,/no automatic email sent/);
 assert.match(html,/Woodland does not send an email automatically/);
 console.log('PASS: invitation instructions, approved email, safe email draft, clipboard and fallback, active unlinked profiles only');
})().catch(e=>{console.error(e);process.exitCode=1});
