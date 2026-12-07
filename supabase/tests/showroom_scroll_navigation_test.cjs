const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../../showroom.js'),'utf8');
class Element {
  constructor(tag,text){this.tagName=tag;this.textContent=text||"";this.children=[];this.listeners={};this.attributes={};this.scrollWidth=1400;this.clientWidth=400;this._scrollLeft=0;}
  append(...items){this.children.push(...items)}
  setAttribute(name,value){this.attributes[name]=value}
  addEventListener(name,callback){this.listeners[name]=callback}
  createTHead(){return this}
  createTBody(){return this}
  insertRow(){const e=new Element("tr");this.append(e);return e}
  insertCell(){const e=new Element("td");this.append(e);return e}
  get scrollLeft(){return this._scrollLeft}
  set scrollLeft(value){this._scrollLeft=Math.max(0,Math.min(this.scrollWidth-this.clientWidth,value))}
}
let observer;
class ResizeObserver {constructor(callback){this.callback=callback;observer=this}observe(){}disconnect(){this.disconnected=true}}
const context=vm.createContext({Node:Element,ResizeObserver,document:{createElement:tag=>new Element(tag)}});
const start=source.indexOf("const node =");
const end=source.indexOf("function nairobi",start);
vm.runInContext(source.slice(start,end),context);
const section=vm.runInContext('table(["Order","Amount paid","Balance","Payment status"],[["1","5000","20000","Partial"]])',context);
const [nav,wrapper]=section.children;
const [left,slider,right]=nav.children[1].children;
observer.callback();
assert.equal(nav.hidden,false);
assert.equal(slider.max,"1000");
assert.equal(left.disabled,true);
assert.equal(right.disabled,false);
right.onclick();
assert.equal(wrapper.scrollLeft,320);
assert.equal(slider.value,"320");
left.onclick();
assert.equal(wrapper.scrollLeft,0);
slider.value="1000";
slider.listeners.input();
assert.equal(wrapper.scrollLeft,1000);
assert.equal(right.disabled,true);
wrapper.scrollLeft=250;
wrapper.listeners.scroll();
assert.equal(slider.value,"250");
assert.equal(slider.attributes["aria-valuetext"],"25% across table");
wrapper.clientWidth=900;
observer.callback();
assert.equal(slider.max,"500");
wrapper.clientWidth=1400;wrapper.scrollLeft=0;
observer.callback();
assert.equal(nav.hidden,true);
vm.runInContext("disposeTableNavigation()",context);
assert.equal(observer.disconnected,true);
console.log("PASS: top control, arrow navigation, range and native scroll sync, resize, overflow detection and cleanup");
