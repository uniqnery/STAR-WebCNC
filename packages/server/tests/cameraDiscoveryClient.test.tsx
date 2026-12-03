import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
const mock=vi.hoisted(()=>({getConfigs:vi.fn(),saveConfigs:vi.fn()}));
vi.mock('../../web/src/lib/api',()=>({cameraServerApi:mock}));
import {cameraForServer,useCameraStore,type CameraConfig}from '../../web/src/stores/cameraStore';
import {CameraModal}from '../../web/src/components/CameraModal';
const camera:CameraConfig={id:'camera-test',name:'test',ipAddress:'192.168.0.60',rtspPort:554,username:'admin',password:'',streamPath:'',enabled:true};
beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn()});useCameraStore.setState({cameras:[]})});
it('keeps the server password mask when loading and saving settings',async()=>{
 mock.getConfigs.mockResolvedValue({success:true,data:[{...camera,password:'●●●●●●',streamPath:'/stream1'}]});
 mock.saveConfigs.mockResolvedValue({success:true});
 await useCameraStore.getState().loadFromServer();await useCameraStore.getState().syncToServer();
 expect(mock.saveConfigs.mock.calls[0][0][0].password).toBe('●●●●●●');
});
it('decodes legacy cached credentials without mutating the source camera',()=>{
 const legacy={...camera,password:btoa('test-password')};expect(cameraForServer(legacy).password).toBe('test-password');expect(legacy.password).toBe(btoa('test-password'));
});
it('offers connection discovery and keeps port/path inside closed advanced settings',()=>{
 const html=renderToStaticMarkup(<CameraModal camera={camera} machines={[]} isCreating onChange={()=>{}} onSave={()=>{}} onCancel={()=>{}} />);
 expect(html).toContain('연결 확인');expect(html).toContain('<details>');expect(html).not.toContain('<details open');
 expect(html).toMatch(/disabled=""[^>]*>등록/);
 expect(html).toContain('max-h-[calc(100dvh-2rem)]');expect(html).toContain('overflow-y-auto');
});
it('allows an existing unchanged connection to save non-connection edits without probing',()=>{
 const html=renderToStaticMarkup(<CameraModal camera={{...camera,streamPath:'/stream1'}} machines={[]} isCreating={false} onChange={()=>{}} onSave={()=>{}} onCancel={()=>{}} />);
 expect(html).not.toMatch(/disabled=""[^>]*>저장/);
});
it('locks the selected machine when registering within machine management',()=>{
 const html=renderToStaticMarkup(<CameraModal camera={{...camera,assignedMachineId:'MC-002'}} machines={[{machineId:'MC-002',name:'2호기'}]} machineLocked isCreating onChange={()=>{}} onSave={()=>{}} onCancel={()=>{}} />);
 expect(html).toMatch(/<select disabled=""/);expect(html).toContain('value="MC-002" selected=""');expect(html).toContain('2호기');
});
it('clears stale viewing state when the last camera was deleted on the server',async()=>{
 useCameraStore.setState({cameras:[camera],cameraEnabled:true});
 mock.getConfigs.mockResolvedValue({success:true,data:[]});
 await useCameraStore.getState().loadFromServer();
 expect(useCameraStore.getState().cameras).toEqual([]);expect(useCameraStore.getState().cameraEnabled).toBe(false);
});
