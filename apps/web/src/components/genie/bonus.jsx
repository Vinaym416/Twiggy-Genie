import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useRouter } from "@tanstack/react-router";
import { Users, Copy, RefreshCw, Volume2, VolumeX, Clock3, ChevronRight, Plus, Minus, X, Link2, ShoppingBag, Utensils, Search, CheckCircle2, Wallet } from "lucide-react";
import { Button } from "./ui";
import { formatINR } from "./commerce";
import { groupTokenFromHash } from "@/lib/api";

export function MealSuggestions({ actions, profile, busy }) {
  const [suggestions,setSuggestions]=useState(null);
  const [unavailable,setUnavailable]=useState(false);
  const current=useRef(actions); current.current=actions;
  useEffect(()=>{
    let active=true;
    const update=()=>current.current.mealSuggestions?.().then(data=>{
      if(active){setSuggestions(data);setUnavailable(false);}
    }).catch(()=>{if(active){setSuggestions(null);setUnavailable(true);}});
    update();
    const timer=setInterval(()=>{if(!document.hidden)update();},5*60*1000);
    return ()=>{active=false;clearInterval(timer);};
  },[profile?.city,profile?.diet,profile?.budget,profile?.allergens?.join(",")]);
  if(!suggestions && !unavailable)return null;
  return <section className="meal-suggestions" aria-label="Suggestions for the time of day">
    <div className="flex items-center gap-3 mb-3">
      <span className="group-feature-icon"><Clock3 size={17}/></span>
      <div className="min-w-0"><h3 className="font-semibold">{suggestions?.label || "Meal suggestions"}</h3><p className="text-xs text-muted-foreground mt-1">Something for right now, chosen for your tastes and budget.</p></div>
    </div>
    {unavailable ? <p className="text-xs text-muted-foreground">Suggestions are temporarily unavailable. You can still ask Genie.</p> :
      suggestions.dishes.length ? <div className="meal-suggestions-grid">
        {suggestions.dishes.map(dish=><article className="meal-pick" key={dish.id}>
          <div className="flex items-center justify-between gap-2"><span className="meal-pick-icon"><Utensils size={15}/></span><span className="flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground"><Clock3 size={12}/>{dish.eta}</span></div>
          <h4 className="font-semibold text-sm leading-tight">{dish.name}</h4>
          <p className="text-xs text-muted-foreground">{dish.restaurant}</p>
          {!!dish.allergens?.length && <small className="text-[10px] text-muted-foreground">Contains: {dish.allergens.join(", ")}</small>}
          <div className="meal-pick-footer"><strong>{formatINR(dish.price)}</strong><button type="button" className="meal-add" disabled={!actions.addDish || busy} onClick={()=>actions.addDish(dish.id)}><Plus size={14}/> Add</button></div>
        </article>)}
      </div> : <p className="text-xs text-muted-foreground">No matching dishes for this meal time. Try asking Genie for another idea.</p>}
  </section>;
}

function GroupBudget({group}) {
  const percentage=Math.min(100,Math.max(0,group.total/group.max_total*100));
  return <div className="group-budget">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-xs text-muted-foreground">Group total</p><strong>{formatINR(group.total)}</strong></div>
      <div className="text-right"><p className="text-xs text-muted-foreground">Budget remaining</p><strong>{formatINR(Math.max(0,group.max_total-group.total))}</strong></div>
    </div>
    <div className="group-budget-meter" role="progressbar" aria-label="Group budget used" aria-valuemin={0} aria-valuemax={group.max_total} aria-valuenow={Math.min(group.total,group.max_total)}><span style={{width:percentage+"%"}}/></div>
    <p className="text-xs text-muted-foreground">Budget limit: {formatINR(group.max_total)}</p>
  </div>;
}

export function GroupOrderPanel(props) {
  const router = useRouter({warn:false});
  const lastHash = useRef(groupTokenFromHash());
  const [revision,setRevision] = useState(0);
  useEffect(()=>{
    const sync=()=>{
      const next=groupTokenFromHash();
      if(next!==lastHash.current){
        lastHash.current=next;
        setRevision(n=>n+1);
      }
    };
    window.addEventListener("hashchange",sync);
    window.addEventListener("popstate",sync);
    const unsubscribe=router?.history.subscribe(sync);
    sync();
    return ()=>{
      window.removeEventListener("hashchange",sync);
      window.removeEventListener("popstate",sync);
      unsubscribe?.();
    };
  },[router]);
  return <GroupOrderSession key={revision} {...props} onHashChange={value=>{lastHash.current=value;}}/>;
}

function GroupOrderSession({ actions, profile, cart, busy, onHashChange }) {
  const [token,setToken]=useState(()=>groupTokenFromHash());
  const [open,setOpen]=useState(()=>Boolean(groupTokenFromHash()));
  const [group,setGroup]=useState(null);
  const [budget,setBudget]=useState(profile?.budget || 500);
  const [restaurants,setRestaurants]=useState([]);
  const [searchedBudget,setSearchedBudget]=useState(null);
  const needsSearch=searchedBudget!==Number(budget);
  const [restaurant,setRestaurant]=useState("");
  const [query,setQuery]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [pending,setPending]=useState(false);
  const [clearVersion,setClearVersion]=useState(null);
  const working=useRef(false),current=useRef(actions);current.current=actions;
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const cartConflict=Boolean(group?.owner && cart?.items?.length && cart.restaurant?.id && cart.restaurant.id!==group.restaurant.id);
  const confirmingClear=cartConflict && clearVersion!==null && clearVersion===cart.version;
  const accept=data=>setGroup(old=>!old || data.version>=old.version ? data : old);
  const changeHash=value=>{
    if(!mounted.current)return;
    onHashChange(value);
    const hash=value ? "#group="+value : "";
    window.history.replaceState(window.history.state,"",window.location.pathname+window.location.search+hash);
  };
  useEffect(()=>{
    if(!token || !open)return;
    let active=true;
    const refresh=async()=>{
      if(working.current || document.hidden)return;
      try{const data=await current.current.groupView(token);if(active){accept(data);setError("");}}
      catch(e){if(active){if([404,410].includes(e.status))setGroup(null);setError(e.message);}}
    };
    refresh();const timer=setInterval(refresh,20000);
    return ()=>{active=false;clearInterval(timer);};
  },[token,open]);
  async function run(fn){
    if(working.current)return;
    working.current=true;setPending(true);setError("");setNotice("");
    try{await fn();}catch(e){if(token && [404,410].includes(e.status))setGroup(null);setError(e.message);}
    finally{working.current=false;setPending(false);}
  }
  const loadRestaurants=()=>run(async()=>{
    if(!Number.isInteger(Number(budget)) || Number(budget)<1 || Number(budget)>1000000)throw new Error("Enter a valid group budget.");
    const response=await actions.groupRestaurants(Number(budget));
    setRestaurants(response.restaurants);setRestaurant(response.restaurants[0]?.id || "");setSearchedBudget(Number(budget));
    if(!response.restaurants.length)setNotice("No matching open restaurants within this budget.");
  });
  const create=()=>run(async()=>{
    if(needsSearch || !restaurant)throw new Error("Find restaurants for your updated budget first.");
    const data=await actions.groupCreate({restaurant_id:restaurant,max_total:Number(budget)});
    setGroup(data);setToken(data.token);changeHash(data.token);setNotice("Group created. Share the link with friends.");
  });
  const edit=data=>run(async()=>{
    try{accept(await actions.groupEdit({token,version:group.version,...data}));}
    catch(e){await actions.groupView(token).then(accept).catch(()=>{});throw e;}
  });
  const leave=()=>{setClearVersion(null);setToken("");setGroup(null);changeHash("");setRestaurants([]);setRestaurant("");setSearchedBudget(null);setQuery("");setError("");setNotice("");setOpen(false);};
  if(!actions.groupCreate)return null;
  const invite=token ? window.location.origin+"/genie#group="+token : "";
  const portions=group?.items.reduce((sum,item)=>sum+item.quantity,0) || 0;
  const visibleMenu=group?.menu?.filter(d=>d.name.toLowerCase().includes(query.trim().toLowerCase())) || [];
  const expiry=group?.expires_at ? new Date(group.expires_at).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"})+" IST" : "";
  return <section className="group-feature" aria-label="Group order">
    <Dialog.Root open={open} onOpenChange={value=>{setOpen(value);if(!value)setClearVersion(null);}}>
      <Dialog.Trigger asChild>
        <button type="button" className="group-feature-trigger" aria-label="Group order">
          <span className="group-feature-icon"><Users size={20}/></span>
          <span className="group-feature-text"><strong>{group?.restaurant.name || "Order together"}</strong><small>{group ? portions+" portions in your group" : "Share a menu and order with friends."}</small></span>
          <span className="group-feature-action">{token ? "View group" : "Start group"}<ChevronRight size={15}/></span>
        </button>
      </Dialog.Trigger>
      {!open && notice && <p className="group-inline-success" role="status"><CheckCircle2 size={15}/>{notice}</p>}
      <Dialog.Portal>
        <Dialog.Overlay className="group-dialog-overlay"/>
        <Dialog.Content className="group-dialog">
          <header className="group-dialog-header">
            <span className="group-feature-icon"><Users size={22}/></span>
            <div className="min-w-0"><Dialog.Title className="group-dialog-title">Group order</Dialog.Title><Dialog.Description className="text-xs text-muted-foreground mt-1">{group ? "Everyone picks. The host reviews and approves." : "Good food, better together."}</Dialog.Description></div>
            <Dialog.Close asChild><button type="button" className="group-close-icon" aria-label="Close group view"><X size={20}/></button></Dialog.Close>
          </header>
          <div className="group-dialog-body">
            {!token && <>
              <div className="group-create-intro">
                <h3 className="text-xl font-semibold tracking-tight mb-2">Plan a meal with friends</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">Choose one restaurant and a budget. Share a private link so everyone can add their own dishes.</p>
                <div className="group-steps"><span><Wallet size={14}/> Set a budget</span><span><Utensils size={14}/> Choose a menu</span><span><Link2 size={14}/> Invite friends</span></div>
              </div>
              <div className="group-form-row">
                <label className="group-field"><span>Group budget (INR)</span><input className="group-input" type="number" min="1" max="1000000" step="1" inputMode="numeric" value={budget} disabled={pending} onChange={e=>{setBudget(e.target.value);setError("");setNotice("");}}/><small>Maximum total for everyone's choices</small></label>
                <Button type="button" variant="outline" className="group-find" disabled={pending || busy} onClick={loadRestaurants}><Search size={15}/> Find restaurants</Button>
              </div>
              {!!restaurants.length && <label className="group-field"><span>Choose a restaurant</span><select aria-label="Group restaurant" className="group-input" value={restaurant} disabled={needsSearch || pending} onChange={e=>setRestaurant(e.target.value)}>{restaurants.map(r=><option key={r.id} value={r.id}>{r.name} - {r.cuisine}</option>)}</select><small>{needsSearch ? "Find restaurants again for your updated budget." : `${restaurants.length} open restaurants match your preferences`}</small></label>}
              <p className="group-help"><CheckCircle2 size={16}/> Everyone's dietary restrictions apply to the shared meal. Only the host can review and place the order.</p>
            </>}
            {token && group && <>
              <div className="group-active-top">
                <div className="min-w-0"><span className="group-kicker">{group.owner ? "You are the host" : "Guest"}</span><h3>{group.restaurant.name}</h3><p>{portions} {portions===1 ? "portion" : "portions"}{expiry && " · Link expires "+expiry}</p></div>
                <button type="button" className="group-text-action" disabled={pending} onClick={()=>run(async()=>accept(await actions.groupView(token)))}><RefreshCw size={15}/> Refresh choices</button>
              </div>
              <GroupBudget group={group}/>
              <div className="group-invite">
                <span className="group-invite-icon"><Link2 size={18}/></span>
                <div className="min-w-0 flex-1"><label className="text-xs font-semibold" htmlFor="group-invite-link">Invite friends</label><div className="group-invite-row">
                  <input id="group-invite-link" aria-label="Group invite link" className="group-input" readOnly value={invite} onFocus={e=>e.target.select()}/>
                  <button type="button" className="group-copy" disabled={pending} onClick={()=>run(async()=>{await navigator.clipboard.writeText(invite);setNotice("Link copied!");})}><Copy size={14}/> Copy link</button>
                </div></div>
              </div>
              <div className="group-menu-layout">
                <section className="group-list-panel">
                  <div className="group-list-heading"><div><h4>Menu for your group</h4><p>Choose your own portions</p></div><span className="group-count">{group.menu.length}</span></div>
                  <label className="group-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search dishes" aria-label="Search group menu"/></label>
                  {visibleMenu.length ? <ul className="group-menu-list">{visibleMenu.map(d=>{
                    const quantity=group.items.find(item=>item.mine && item.dish_id===d.id)?.quantity || 0;
                    const overBudget=Number(group.total)+Number(d.price)>Number(group.max_total);
                    return <li key={d.id} className="group-menu-item"><div className="group-menu-copy"><strong>{d.name}</strong><span>{formatINR(d.price)}</span>{d.allergens.length>0 && <small>Contains: {d.allergens.join(", ")}</small>}{overBudget && <small>Not enough group budget remaining</small>}</div>
                      <div className="group-quantity"><button type="button" aria-label={"Decrease "+d.name} disabled={pending || !quantity} onClick={()=>edit({dish_id:d.id,quantity:quantity-1})}><Minus size={14}/></button><span aria-label="Your quantity">{quantity}</span><button type="button" aria-label={"Add "+d.name} disabled={pending || quantity>=50 || overBudget} onClick={()=>edit({dish_id:d.id,quantity:quantity+1})}><Plus size={14}/></button></div>
                    </li>;
                  })}</ul> : <div className="group-empty"><Utensils size={22}/><p>{query ? "No matching dishes." : "No safe menu items match the group preferences."}</p></div>}
                </section>
                <section className="group-list-panel">
                  <div className="group-list-heading"><div><h4>Shared choices</h4><p>Everyone's dishes</p></div><span className="group-count">{portions}</span></div>
                  {group.items.length ? <ul className="group-choice-list">{group.items.map(item=><li className="group-choice-item" key={item.id}>
                    <div className="group-choice-top"><strong>{item.name}</strong><span>{item.line_total==null?"Unavailable":formatINR(item.line_total)}</span></div>
                    <div className="group-choice-bottom"><span className="group-person">{item.mine ? "Your choice" : "Friend's choice"}</span><span className="group-person">Qty {item.quantity}</span>{(item.mine || group.owner) && <button type="button" aria-label={"Remove "+item.name} disabled={pending} onClick={()=>edit({remove_id:item.id})}>Remove</button>}</div>
                    {item.blocked && <small className="text-destructive">Not eligible for the group</small>}
                  </li>)}</ul> : <div className="group-empty"><ShoppingBag size={24}/><p>No choices yet</p><small>Add something delicious from the menu.</small></div>}
                </section>
              </div>
            </>}
            {token && !group && !error && <div role="status" className="group-empty">Loading your group link...</div>}
            {cartConflict && group.can_import && <div className="group-list-panel p-3 space-y-2" role="group" aria-label="Switch restaurants">
              <p className="text-sm font-semibold">Your cart is from {cart.restaurant.name}.</p>
              <p className="text-xs text-muted-foreground">Keep your current cart, or clear it to add this group's choices. Your group will stay unchanged.</p>
              {confirmingClear ? <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={pending || busy} onClick={()=>run(async()=>{
                  if(await actions.clearCart()===false)throw new Error("Could not clear the cart. Refresh and try again.");
                  setClearVersion(null);
                  setNotice("Cart cleared. You can now add the group to your cart.");
                })}>Confirm clear cart</Button>
                <Button type="button" variant="outline" disabled={pending} onClick={()=>setClearVersion(null)}>Keep my cart</Button>
              </div> : <Button type="button" variant="outline" disabled={!actions.clearCart || pending || busy} onClick={()=>setClearVersion(cart.version)}>Clear cart to switch restaurant</Button>}
            </div>}
            {notice && <p role="status" className="group-feedback"><CheckCircle2 size={15}/>{notice}</p>}
            {error && <p role="alert" className="group-feedback group-feedback-error">{error}</p>}
          </div>
          <footer className="group-dialog-footer">
            {token ? <>
              <button type="button" className="group-leave" disabled={pending} onClick={leave}>Leave group view</button>
              {group?.owner ? <div className="group-footer-actions"><Button type="button" variant="outline" disabled={pending} onClick={()=>run(async()=>{await actions.groupClose(token);leave();})}>Close group</Button><Button type="button" disabled={pending || busy || !group.can_import || cartConflict} onClick={()=>run(async()=>{await actions.groupImport({token,version:group.version});leave();setNotice("Choices added to your cart. Use Review order to confirm before placing.");})}><ShoppingBag size={16}/> Add group to my cart</Button></div> : group && <span className="group-guest-note">The host will review and approve the order.</span>}
            </> : <><span className="group-guest-note">Your invitation expires after two hours.</span><Button type="button" disabled={pending || busy || needsSearch || !restaurant} onClick={create}>Create group order <ChevronRight size={16}/></Button></>}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </section>;
}

export function useSpeechOutput() {
  const [available,setAvailable]=useState(false);
  const [speaking,setSpeaking]=useState(null);
  const [speechError,setSpeechError]=useState("");
  const active=useRef(null);
  useEffect(()=>{
    setAvailable(Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance));
    return ()=>{if(active.current){active.current=null;window.speechSynthesis?.cancel();}};
  },[]);
  const play=(id,text)=>{
    if(!available)return;
    if(active.current===id){active.current=null;window.speechSynthesis.cancel();setSpeaking(null);return;}
    active.current=id;window.speechSynthesis.cancel();
    const speech=new window.SpeechSynthesisUtterance(text.replace(/[*`|]/g," ").replace(/\s+/g," "));
    speech.lang=/[\u0900-\u097F]/.test(text)?"hi-IN":"en-IN";
    const voice=window.speechSynthesis.getVoices?.().find(v=>v.lang===speech.lang);
    if(voice)speech.voice=voice;
    speech.onend=()=>{if(active.current===id){active.current=null;setSpeaking(null);}};
    speech.onerror=e=>{if(active.current===id){active.current=null;setSpeaking(null);if(e.error!=="canceled" && e.error!=="interrupted")setSpeechError("Audio is unavailable. You can still read the reply.");}};
    setSpeechError("");setSpeaking(id);
    try{window.speechSynthesis.speak(speech);}catch{active.current=null;setSpeaking(null);setSpeechError("Audio is unavailable. You can still read the reply.");}
  };
  return {available,speaking,speechError,play};
}
export function SpeakReply({ voice, message }) {
  if(!voice.available || !message.text?.trim())return null;
  const reading=voice.speaking===message.id;
  return <button type="button" className="inline-flex items-center gap-1 text-xs text-muted-foreground ml-3" aria-label={reading?"Stop reading reply":"Read reply aloud"} onClick={()=>voice.play(message.id,message.text)}>
    {reading?<VolumeX size={14}/>:<Volume2 size={14}/>} {reading?"Stop":"Listen"}
  </button>;
}