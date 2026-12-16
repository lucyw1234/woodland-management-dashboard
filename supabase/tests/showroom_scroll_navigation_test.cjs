const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../../showroom.js'),'utf8');
class Element {
  constructor(tag,text){this.tagName=tag;this.textContent=text||"";this.children=[];this.listeners={};this.attributes={};this.scrollWidth=1400;this.clientWidth=400;this._scrollLeft=0;this.style={setProperty:(k,v)=>{this.style[k]=v}};this.rect={width:1400,height:32};}
  append(...items){this.children.push(...items)}
  setAttribute(name,value){this.attributes[name]=value}
  addEventListener(name,callback){this.listeners[name]=callback}
  createTHead(){const e=new Element("thead");this.append(e);return e}
  createTBody(){const e=new Element("tbody");this.append(e);return e}
  get cells(){return this.children}
  getBoundingClientRect(){return this.rect}
  cloneNode(deep){const e=new Element(this.tagName,this.textContent);e.className=this.className;e.scope=this.scope;if(deep)e.append(...this.children.map(c=>c.cloneNode(true)));return e}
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
const [sticky,wrapper]=section.children;
const [nav,headerViewport]=sticky.children;
const [headerTable]=headerViewport.children;
const [colgroup,mirror]=headerTable.children;
const [table]=wrapper.children;
const [originalHead]=table.children;
const headings=originalHead.children[0].children;
[150,350,350,550].forEach((width,index)=>{headings[index].rect.width=width;});
const [left,slider,right]=nav.children[1].children;
observer.callback();
assert.equal(nav.hidden,false);
assert.equal(sticky.className,"showroom-sticky-heading");
assert.equal(headerViewport.hidden,false);
assert.equal(headerViewport.attributes["aria-hidden"],"true");
assert.deepEqual(mirror.children[0].children.map(cell=>cell.textContent),["Order","Amount paid","Balance","Payment status"]);
assert.deepEqual(colgroup.children.map(col=>col.style.width),["150px","350px","350px","550px"]);
assert.equal(headerTable.style.width,"1400px");
assert.equal(section.style["--showroom-heading-height"],"32px");
assert.equal(headerViewport.style.height,"32px");
assert.equal(slider.max,"1000");
assert.equal(left.disabled,true);
assert.equal(right.disabled,false);
right.onclick();
assert.equal(wrapper.scrollLeft,320);
assert.equal(slider.value,"320");
assert.equal(headerViewport.scrollLeft,320);
left.onclick();
assert.equal(wrapper.scrollLeft,0);
slider.value="1000";
slider.listeners.input();
assert.equal(wrapper.scrollLeft,1000);
assert.equal(headerViewport.scrollLeft,1000);
assert.equal(right.disabled,true);
wrapper.scrollLeft=250;
wrapper.listeners.scroll();
assert.equal(slider.value,"250");
assert.equal(headerViewport.scrollLeft,250);
assert.equal(slider.attributes["aria-valuetext"],"25% across table");
wrapper.clientWidth=900;
observer.callback();
assert.equal(slider.max,"500");
assert.equal(headerViewport.style.width,"900px");
wrapper.clientWidth=1400;wrapper.scrollLeft=0;
observer.callback();
assert.equal(nav.hidden,true);
assert.equal(headerViewport.hidden,false);
assert.equal(headerViewport.scrollLeft,0);
vm.runInContext("disposeTableNavigation()",context);
assert.equal(observer.disconnected,true);
console.log("PASS: sticky header mirror, measured columns, arrow navigation, range and native scroll sync, resize, overflow detection and cleanup");

const css=fs.readFileSync(require("node:path").join(__dirname,"../../staff.css"),"utf8");
assert.match(css,/\.showroom-sticky-heading\s*\{[^}]*position:sticky;\s*top:0;/);
assert.match(css,/\.showroom-scroll\s*\{[^}]*margin-top:calc\(-1 \* var\(--showroom-heading-height, 0px\)\)/);
