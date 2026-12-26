import {describe,it,expect,vi} from 'vitest';
import {API_URL,readEvents,profileBody,isApproximateCityCenter,orderView,request} from '../lib/api';
function chunks(text) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({start(controller){
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }}));
}
describe('live API contracts',()=>{
  it('sends same-origin cookie requests with a CSRF header',async()=>{
    const fetchMock=vi.fn().mockResolvedValue(new Response('{}',{status:200,headers:{'Content-Type':'application/json'}}));
    vi.stubGlobal('fetch',fetchMock);
    try {
      await request('/auth/login',{body:{email:'demo@example.test',password:'test-password'}});
      expect(API_URL).toBe('/api');
      expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/login');
      expect(fetchMock.mock.calls[0][1].credentials).toBe('same-origin');
      expect(fetchMock.mock.calls[0][1].headers['X-Twiggy-Web']).toBe('1');
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('decodes split NDJSON and multibyte currency without losing the last event',async()=>{
    const events=[];
    await readEvents(chunks('{"text":"₹250"}\n{"type":"done"}'),'ndjson',e=>events.push(e));
    expect(events).toEqual([{text:'₹250'},{type:'done'}]);
  });
  it('dispatches SSE only at complete event boundaries',async()=>{
    const events=[];
    await readEvents(chunks('event: status\r\ndata: {"status":\r\ndata: "CANCELLED"}\r\n\r\n'),'sse',e=>events.push(e));
    expect(events).toEqual([{status:'CANCELLED'}]);
  });
  it('sends only accepted profile fields and resolves approximate coordinates',()=>{
    expect(profileBody({city:'Pune',diet:'veg',address:'Demo',budget:300,allergens:[],name:'ignored',approximateCityCenter:true}))
      .toEqual({city:'Pune',diet:'veg',address:'Demo',budget:300,allergens:[],lat:18.5204,lng:73.8567});
  });
  it('shows canonical city-center coordinates as approximate after sign-in', () => {
    expect(isApproximateCityCenter({city:'Pune',lat:18.5204,lng:73.8567})).toBe(true);
    expect(isApproximateCityCenter({city:'Pune',lat:18.5205,lng:73.8567})).toBe(false);
  });
  it('does not present future tracking events as completed',()=>{
    const order=orderView({placed_at:'2026-12-24T00:00:00Z',timeline:[
      {status:'PLACED',completed:true,at:'2026-12-24T00:00:00Z'},
      {status:'DELIVERED',completed:false,at:'2026-12-24T00:02:00Z'}]});
    expect(order.events.map(e=>e.label)).toEqual(['PLACED']);
  });
});
