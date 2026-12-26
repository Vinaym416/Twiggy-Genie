import React,{useState} from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer, ConversationFeed } from '../components/genie/workspace';
import { GroupOrderPanel, MealSuggestions } from '../components/genie/bonus';
import { LiveCart } from '../components/genie/commerce';
import { groupTokenFromHash } from '../lib/api';

afterEach(()=>{cleanup();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
it('speech recognition inserts editable text; only explicit send submits',async()=>{
 let instance;
 class Recognition {
  constructor(){instance=this;}
  start(){}
  stop(){this.onend?.();}
  abort(){}
 }
 vi.stubGlobal('SpeechRecognition',Recognition);
 const send=vi.fn();
 function Demo(){const [value,setValue]=useState('');return <Composer value={value} onChange={setValue} onSubmit={send}/>;}
 render(<Demo/>);
 fireEvent.click(await screen.findByRole('button',{name:'Dictate message'}));
 expect(instance.lang).toBe('en-IN');
 instance.onresult({results:[{0:{transcript:'Mujhe dosa chahiye'},isFinal:true}]});
 await waitFor(()=>expect(screen.getByRole('textbox',{name:'Message Genie'})).toHaveValue('Mujhe dosa chahiye'));
 expect(send).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Stop microphone'}));
 fireEvent.change(screen.getByRole('textbox',{name:'Message Genie'}),{target:{value:'Mujhe ek dosa chahiye'}});
 fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 expect(send).toHaveBeenCalledWith('Mujhe ek dosa chahiye');
});
it('reply speech plays only on user click and can be stopped',async()=>{
 const speak=vi.fn(),cancel=vi.fn();
 vi.stubGlobal('speechSynthesis',{speak,cancel,getVoices:()=>[]});
 vi.stubGlobal('SpeechSynthesisUtterance',class {constructor(text){this.text=text;}});
 render(<ConversationFeed messages={[{id:'a',role:'assistant',text:'Hello! **What are you craving?**'}]}/>);
 const button=await screen.findByRole('button',{name:'Read reply aloud'});
 expect(speak).not.toHaveBeenCalled();fireEvent.click(button);
 expect(speak).toHaveBeenCalledTimes(1);
 expect(speak.mock.calls[0][0].text).toContain('What are you craving?');
 fireEvent.click(screen.getByRole('button',{name:'Stop reading reply'}));
 expect(cancel).toHaveBeenCalled();
});
it('group invite fragments validate format and guest sees safe shared choices without checkout',async()=>{
 const token='A'.repeat(43);
 expect(groupTokenFromHash('#group='+token)).toBe(token);
 expect(groupTokenFromHash('#group=bad')).toBe('');
 window.history.replaceState(null,'','/genie#group='+token);
 const group={owner:false,restaurant:{name:'Actual restaurant'},version:0,max_total:1000,total:0,items:[],menu:[{id:'D0001',name:'Dosa',price:200,allergens:[]}]};
 const groupView=vi.fn().mockResolvedValue(group);
 const groupEdit=vi.fn().mockResolvedValue({...group,version:1,total:200,items:[{id:'line',dish_id:'D0001',name:'Dosa',quantity:1,mine:true,line_total:200}]});
 render(<GroupOrderPanel actions={{groupCreate:vi.fn(),groupView,groupEdit}} profile={{budget:500}}/>);
 await screen.findByRole('heading',{name:'Actual restaurant'});
 expect(screen.getByRole('dialog',{name:'Group order'})).toBeVisible();
 expect(groupView).toHaveBeenCalledWith(token);
 fireEvent.click(screen.getByRole('button',{name:'Add Dosa'}));
 await waitFor(()=>expect(groupEdit).toHaveBeenCalledWith({token,version:0,dish_id:'D0001',quantity:1}));
 expect(screen.queryByRole('button',{name:'Add group to my cart'})).toBeNull();
 expect(await screen.findByText('Your choice')).toBeVisible();
});
it('shows actual time-based suggestions and delegates cart action to existing handler',async()=>{
 const addDish=vi.fn(),mealSuggestions=vi.fn().mockResolvedValue({period:'breakfast',label:'Breakfast picks',dishes:[{id:'D0001',name:'Actual Dosa',restaurant:'Catalogue restaurant',price:200,eta:'20 min',rating:4,allergens:[]}]});
 render(<MealSuggestions actions={{addDish,mealSuggestions}} profile={{city:'Bengaluru',budget:500,diet:'veg',allergens:[]}}/>);
 expect(await screen.findByText('Breakfast picks')).toBeVisible();
 expect(screen.getByText('Actual Dosa')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Add',exact:true}));
 expect(addDish).toHaveBeenCalledWith('D0001');
});
it("keeps group restaurant layout stable while editing budget and requires a fresh search", async () => {
 const groupRestaurants=vi.fn().mockResolvedValue({restaurants:[{id:"R1",name:"Test restaurant",cuisine:"Indian"}]});
 const groupCreate=vi.fn();
 render(<GroupOrderPanel actions={{groupRestaurants,groupCreate}} profile={{budget:500}}/>);
 fireEvent.click(screen.getByRole("button",{name:"Group order"}));
 fireEvent.click(screen.getByRole("button",{name:"Find restaurants"}));
 const restaurant=await screen.findByRole("combobox",{name:"Group restaurant"});
 const budget=screen.getByRole("spinbutton",{name:/Group budget/});
 const create=screen.getByRole("button",{name:/Create group order/});
 expect(create).toBeEnabled();
 fireEvent.change(budget,{target:{value:"750"}});
 expect(restaurant).toBeVisible();
 expect(restaurant).toBeDisabled();
 expect(create).toBeDisabled();
 expect(groupRestaurants).toHaveBeenCalledTimes(1);
 expect(groupCreate).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Find restaurants"}));
 await waitFor(()=>expect(create).toBeEnabled());
 expect(groupRestaurants).toHaveBeenLastCalledWith(750);
});

it("opens invitations in the already-mounted workspace and replaces the previous group",async()=>{
 const makeGroup=name=>({owner:false,restaurant:{id:name,name},version:0,max_total:500,total:0,items:[],menu:[]});
 const first="A".repeat(43),second="B".repeat(43);
 const groupView=vi.fn(token=>Promise.resolve(makeGroup(token===first?"First restaurant":"Second restaurant")));
 render(<GroupOrderPanel actions={{groupCreate:vi.fn(),groupView}}/>);
 expect(screen.queryByRole("dialog")).toBeNull();
 window.history.pushState(null,"","/genie#group="+first);
 fireEvent(window,new HashChangeEvent("hashchange"));
 expect(await screen.findByRole("heading",{name:"First restaurant"})).toBeVisible();
 window.history.pushState(null,"","/genie#group="+second);
 fireEvent(window,new HashChangeEvent("hashchange"));
 expect(await screen.findByRole("heading",{name:"Second restaurant"})).toBeVisible();
 expect(screen.queryByRole("heading",{name:"First restaurant"})).toBeNull();
 expect(groupView).toHaveBeenLastCalledWith(second);
});
it("disables adding dishes beyond the group budget and allows decreasing quantities",async()=>{
 const token="A".repeat(43);
 window.history.replaceState(null,"","/genie#group="+token);
 const group={owner:false,restaurant:{id:"R1",name:"Test restaurant"},version:1,max_total:500,total:400,items:[{id:"line",dish_id:"D1",name:"Dosa",quantity:2,mine:true,line_total:400}],menu:[{id:"D1",name:"Dosa",price:200,allergens:[]},{id:"D2",name:"Tea",price:100,allergens:[]}]};
 const groupEdit=vi.fn().mockResolvedValue({...group,version:2,total:200,items:[{...group.items[0],quantity:1,line_total:200}]});
 render(<GroupOrderPanel actions={{groupCreate:vi.fn(),groupView:vi.fn().mockResolvedValue(group),groupEdit}}/>);
 expect(await screen.findByRole("button",{name:"Add Dosa"})).toBeDisabled();
 expect(screen.getByText("Not enough group budget remaining")).toBeVisible();
 expect(screen.getByRole("button",{name:"Add Tea"})).toBeEnabled();
 fireEvent.click(screen.getByRole("button",{name:"Decrease Dosa"}));
 await waitFor(()=>expect(screen.getByRole("button",{name:"Add Dosa"})).toBeEnabled());
 expect(groupEdit).toHaveBeenCalledWith({token,version:1,dish_id:"D1",quantity:1});
});
it("requires explicit clearing of a conflicting cart before a separate group import",async()=>{
 const token="A".repeat(43);
 window.history.replaceState(null,"","/genie#group="+token);
 const group={owner:true,restaurant:{id:"R1",name:"Group restaurant"},version:1,max_total:500,total:200,items:[{id:"line",dish_id:"D1",name:"Dosa",quantity:1,mine:true,line_total:200}],menu:[],can_import:true};
 const groupImport=vi.fn().mockResolvedValue({});
 const clearCart=vi.fn().mockResolvedValue(true);
 function Demo(){
   const [cart,setCart]=useState({version:3,restaurant:{id:"R2",name:"Other restaurant"},items:[{id:"D2"}]});
   return <GroupOrderPanel cart={cart} actions={{groupCreate:vi.fn(),groupView:()=>Promise.resolve(group),groupImport,clearCart:async()=>{await clearCart();setCart({version:4,items:[]});return true;}}}/>;
 }
 render(<Demo/>);
 const add=await screen.findByRole("button",{name:"Add group to my cart"});
 expect(add).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"Clear cart to switch restaurant"}));
 fireEvent.click(screen.getByRole("button",{name:"Keep my cart"}));
 expect(clearCart).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Clear cart to switch restaurant"}));
 fireEvent.click(screen.getByRole("button",{name:"Confirm clear cart"}));
 await waitFor(()=>expect(add).toBeEnabled());
 expect(clearCart).toHaveBeenCalledTimes(1);
 expect(groupImport).not.toHaveBeenCalled();
 fireEvent.click(add);
 await waitFor(()=>expect(groupImport).toHaveBeenCalledWith({token,version:1}));
});
it("clears a normal cart only after confirmation",async()=>{
 const onClear=vi.fn().mockResolvedValue(true);
 render(<LiveCart cart={{version:1,items:[{id:"1",name:"Dosa",quantity:1,lineTotal:200}],total:200}} onClear={onClear}/>);
 fireEvent.click(screen.getByRole("button",{name:"Clear cart",exact:true}));
 fireEvent.click(screen.getByRole("button",{name:"Keep my cart"}));
 expect(onClear).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Clear cart",exact:true}));
 fireEvent.click(screen.getByRole("button",{name:"Confirm clear cart"}));
 await waitFor(()=>expect(onClear).toHaveBeenCalledTimes(1));
});
