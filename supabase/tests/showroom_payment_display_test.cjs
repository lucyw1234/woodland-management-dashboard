const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../../showroom.js'),'utf8');
const start=source.indexOf('  const currency=');
const end=source.indexOf('  function quickStatus',start);
function node(tag,label){return {tag,label,children:[],append(child){this.children.push(child);}}}
const context=vm.createContext({node,Intl});
vm.runInContext(source.slice(start,end),context);
const cases=[
  [{verified_payments_kes:0,pending_payments_kes:25000,balance_kes:25000,total_payable_kes:25000},'25,000','0','Fully recorded','Pending Verification'],
  [{verified_payments_kes:0,pending_payments_kes:5000,balance_kes:25000,total_payable_kes:25000},'5,000','20,000','Partial','Pending Verification'],
  [{verified_payments_kes:20000,pending_payments_kes:5000,balance_kes:5000,total_payable_kes:25000},'25,000','0','Fully recorded','Pending Verification'],
  [{verified_payments_kes:25000,pending_payments_kes:0,balance_kes:0,total_payable_kes:25000},'25,000','0','Paid',null],
  [{verified_payments_kes:0,pending_payments_kes:0,balance_kes:25000,total_payable_kes:25000},'0','25,000','Unpaid',null],
  [{verified_payments_kes:0,pending_payments_kes:0,balance_kes:25000,total_payable_kes:25000,unrecorded_initial_payment_kes:10000},'0','25,000','Not recorded','Saved amount not recorded: KES 10,000'],
  [{verified_payments_kes:0,pending_payments_kes:5000,balance_kes:null,total_payable_kes:null},'5,000','—','Recorded','Pending Verification'],
];
for(const [order,paid,balance,status,detail] of cases){
  context.order=order;const cells=vm.runInContext('paymentColumns(order)',context);
  assert.equal(cells[1].label,paid);assert.equal(cells[2].label,balance);assert.equal(cells[3].label,status);
  assert.equal(cells[3].children[0]?.label||null,detail);
}
console.log('PASS: 7 payment display scenarios, including pending vs verified and legacy drafts.');
