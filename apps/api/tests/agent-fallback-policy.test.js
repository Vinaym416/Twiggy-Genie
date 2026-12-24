import test from 'node:test';
import assert from 'node:assert/strict';
import {extractConstraints,emptyConstraints} from '../src/agent/constraints.js';
import {classifyIntent,planRulesTurn} from '../src/agent/rules-planner.js';
test('free-from suffix and generic meal words do not become unsafe menu queries',()=>{
  for(const text of ['gluten free','gluten-free'])assert.deepEqual(extractConstraints(text).constraints.excludedAllergens,['gluten']);
  assert.equal(extractConstraints('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian').query,null);
  assert.equal(extractConstraints('a vegetarian dinner without dairy under 350').query,null);
  assert.equal(classifyIntent('chicken biryani for two'),'order');
  assert.equal(classifyIntent('find chicken biryani for two'),'search');
});
const dish={id:'D0001',name:'Masala Dosa',price:200,spice_level:3,eta_minutes:25,restaurant_id:'R001'};
function scenario(userText,query=null,restaurants=[{id:'R001',name:'Example',dishes:[dish]}]){
 const names=[]; const plan=planRulesTurn({
   executeTool:async(name,args)=>{
     names.push(name);
     if(name==='search_restaurants') return {ok:true,payload:{ok:true,restaurants}};
     if(name==='add_to_cart'){assert.equal(args.dish_id,'D0001');return {ok:true,payload:{items:[dish]}};}
     if(name==='preview_order') return {ok:true,payload:{items:[{...dish,quantity:1,line_total:200}],total:200,confirmation_id:'test-only',approval_stage:'FIRST'}};
     throw Error('Unexpected tool '+name);
   },profile:{diet:'veg'},state:{lastCandidateIds:[]},constraints:{...emptyConstraints(),minSpice:3,maxTotal:300},
   query,intent:classifyIntent(userText),userText,knownOrderIds:[],
 });return {names,plan};
}
test('explicit generic order creates a real-review draft but never places an order',async()=>{
 const {names,plan}=scenario('order something spicy under 300');
 const result=await plan;assert.deepEqual(names,['search_restaurants','add_to_cart','preview_order']);assert.equal(result.outcome,'preview_ready');assert.equal(result.preview.total,200);
});
test('search-only still never writes; unknown requested dish cannot auto-substitute',async()=>{
 const search=scenario('find something spicy under 300');
 assert.equal((await search.plan).outcome,'informational');
 assert.deepEqual(search.names,['search_restaurants']);
 const missing=scenario('order unavailable meal','unavailable meal',[]);
 assert.equal((await missing.plan).outcome,'clarify');
 assert.ok(missing.names.every(n=>n==='search_restaurants'));
});

