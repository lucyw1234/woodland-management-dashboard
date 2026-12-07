// Run with Node; fixture-only DOM/API harness exercises the actual staff.js handlers.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../../staff.js'),'utf8');
class Element {
  constructor(tag='div',text=''){this.tag=tag;this.textContent=text;this.children=[];this.value='';this.files=[];this.options=[];this.disabled=false;this.classList={add(){},remove(){},toggle(){}};this.listeners={};}
  append(...xs){this.children.push(...xs);}
  replaceChildren(...xs){this.children=xs;this.options=xs;}
  add(x){this.options.push(x);}
  addEventListener(name,fn){this.listeners[name]=fn;}
  setAttribute(name,value){this[name]=value;}
  reset(){}
  focus(){}
  querySelector(){return submit;}
}
const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
const submit=new Element('button'),element=(tag,t)=>new Element(tag,t);
const pid='1b48e543-93e7-4dec-9f72-6c33c4ade995';
let version='2026-12-07T14:00:00Z',photos=[pid+'/a.png',pid+'/b.png',pid+'/c.png'],writes=[],attempted=[],failOnce=true,queries=[];
const product=()=>({id:pid,name:'Fixture bed',category:'Bed',availability:'available',description:'Fixture',starting_price_kes:1000,image_urls:[...photos],catalog_approved:false,version});
function all(el){return [el,...el.children.flatMap(all)];}
const context=vm.createContext({
  $,element,document:{createElement:element},Option:class{constructor(text,value){this.textContent=text;this.value=value;}},
  URLSearchParams,console,Set,Array,Number,confirm:()=>true,
  staffRole:'owner',editingProductId:null,
  photoList:x=>x||[],productPhotoSource:p=>({count:p.image_urls.length}),productPhotoLoader:()=>({load(){},retry:element('button')}),
  renderProductPhoto(){},openProductPhotoViewer(){},details:()=>element('div'),money:String,titleCase:String,pill:()=>element('span'),
  showError:e=>{ $('status').textContent=e.message; },
  preparePhoto:async f=>f,
  uploadPhoto:async(id,f)=>{attempted.push(f.name);if(f.name==='bad.png'&&failOnce){failOnce=false;throw Error('Temporary failure');}photos.push(id+'/'+f.name);version='2026-12-07T14:00:02Z';return {version};},
  api:async(action,data)=>{
    if(action==='update_product'){writes.push(data);assert.equal(data.expected_version,version);photos=photos.filter(p=>!data.remove_photo_paths.includes(p));version='2026-12-07T14:00:01Z';return {id:pid,version};}
    if(action.startsWith('product_detail'))return {product:product()};
    if(action.startsWith('products&')){const q=new URLSearchParams(action.slice(action.indexOf('&')+1));queries.push([q.get('category'),q.get('page')]);return {products:[product()],page:Number(q.get('page')),has_more:Number(q.get('page'))===1,draft_count:159,total_count:162,matched_count:q.get('category')==='sofa'?74:162,category_counts:[{category:'bed',total:78},{category:'sofa',total:74},{category:'chair',total:10}]};}
    throw Error('Unexpected API: '+action);
  },
});
const pick=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
vm.runInContext(pick('let editingProductVersion=', 'function photoList(')+pick('function renderEditProductPhotos(', 'function readyPhotoPicker(')+pick('$("addproduct").onsubmit = async (event) => {','\n};')+'\n};',context);
(async()=>{
  $('product-category').value='all';$('product-filter').value='all';
  await vm.runInContext('showProducts()',context);
  assert.equal($('product-category').options[2].textContent,'Sofas (74)');
  assert.match($('product-counts').textContent,/162 products/);
  $('product-category').value='sofa';await vm.runInContext('showProducts()',context);
  assert.match($('product-counts').textContent,/74 matching/);
  await vm.runInContext('productPage=2;showProducts()',context);
  assert(queries.some(([c,p])=>c==='sofa'&&p==='2'));
  all($('productlist')).find(el=>el.textContent==='Edit').onclick();
  const removalButton=()=>all($('existing-product-photos')).find(el=>el['aria-label']==='Remove photo 2');
  removalButton().onclick();
  all($('existing-product-photos')).find(el=>el['aria-label']==='Undo removal of photo 2').onclick();
  removalButton().onclick();
  for(const name of ['bad.png','good.png']){$('pphotos').files=[{name,size:100,lastModified:1,type:'image/png'}];$('pphotos').listeners.change();}
  assert.equal(vm.runInContext('pendingProductPhotos.length',context),2);
  const event={preventDefault(){},currentTarget:$('addproduct')};
  await $('addproduct').onsubmit(event);
  assert.deepEqual(Array.from(writes[0].remove_photo_paths),[pid+'/b.png']);
  assert.deepEqual(photos,[pid+'/a.png',pid+'/c.png',pid+'/good.png']);
  assert.deepEqual(attempted,['bad.png','good.png']);
  assert.equal(vm.runInContext('pendingProductPhotos.length',context),1);
  assert.match($('status').textContent,/1 failed/);
  await $('addproduct').onsubmit(event);
  assert.deepEqual(attempted,['bad.png','good.png','bad.png']);
  assert.deepEqual(photos,[pid+'/a.png',pid+'/c.png',pid+'/good.png',pid+'/bad.png']);
  assert.equal(writes[1].remove_photo_paths.length,0);
  console.log('PASS: category counts/filter/pagination; exact removal and undo; multi-batch upload; independent failure; retry only failed file.');
})().catch(e=>{console.error(e);process.exitCode=1;});
