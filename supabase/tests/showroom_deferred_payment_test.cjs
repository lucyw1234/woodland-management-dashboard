const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../../showroom.js'),'utf8');
const start=source.indexOf('function initialPaymentValidation(');
const end=source.indexOf('function nairobi(',start);
const ctx=vm.createContext({});
vm.runInContext(source.slice(start,end),ctx);
const base={deferred:true,amountLocked:false,entered:22500,outstanding:2250000,financeEnabled:true,agreedPrice:45000};
function validity(changes={}) {ctx.args={...base,...changes};return vm.runInContext('initialPaymentValidation(args)',ctx);}
assert.equal(validity(),''); // 45,000 total, 22,500 deposit
assert.equal(validity({entered:45000,outstanding:0}),'');
assert.match(validity({entered:45001,outstanding:-100}),/within the total payable/);
assert.match(validity({entered:0,outstanding:4500000}),/Enter the deposit/);
assert.match(validity({financeEnabled:false}),/disabled/);
assert.match(validity({agreedPrice:0}),/agreed price/);
assert.equal(validity({deferred:false,entered:0,outstanding:4500000}),'');
assert.match(source,/order\.payment_arrangement\|\|\(deferred\?"deposit":"full"\)/);
assert.match(source,/if\(deferred\)\{data\.operational_status="pending";data\.fabric_required=false;data\.fabric_bought=false;\}/);
assert.doesNotMatch(source,/Deferred production requires full payment|if\(deferred\)\{arrangement\.value="full"/);
assert.match(source,/confirmation\.required=!amountLocked&&entered>0/);
console.log('PASS: deferred half deposit, full payment, overpayment, zero, finance and price guards, plan selection and hold state.');
