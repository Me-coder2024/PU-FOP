/* eslint-disable @typescript-eslint/no-require-imports */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {resolveGuide,guideName}=require('../lib/supabase/guide-selection.ts');

test('unregistered guide is selectable within grant scope and keeps one profile on retry', async()=>{
 const id=randomUUID(), grant={id:randomUUID(),email:'test.guide123@example.edu',role:'guide',institute_id:'A',department_id:null};
 let profile=null, creates=0;
 const admin={
  from(table){
   let row=table==='role_grants'?grant:profile;
   return {select(){return this},eq(k,v){if(row?.[k]!==v)row=null;return this},maybeSingle(){return {data:row}}};
  },
  auth:{admin:{createUser(options){
   assert.equal(options.email_confirm,false);
   assert.equal(options.email,grant.email);
   assert.equal(options.password,undefined);
   creates++;profile={id,email:options.email};
  }}},
  rpc(name,args){assert.equal(name,'is_assigned_guide');return {data:args.p_guide===id}}
 };
 const choice='grant:'+grant.id;
 assert.equal(guideName(grant.email),'Test Guide');
 assert.equal(await resolveGuide(admin,choice,'B','D'),null);
 grant.department_id='Other';
 assert.equal(await resolveGuide(admin,choice,'A','D'),null);
 grant.department_id=null;
 assert.equal(await resolveGuide(admin,choice,'A','D',false),null);
 assert.equal(creates,0);
 assert.equal(await resolveGuide(admin,choice,'A','D'),id);
 assert.equal(await resolveGuide(admin,choice,'A','D',false),id);
 assert.equal(await resolveGuide(admin,id,'A','D'),id);
 grant.role='hod';
 assert.equal(await resolveGuide(admin,choice,'A','D'),null);
 assert.equal(creates,1);
});

for (const orphan of [true,false]) test('guide save without database trigger, existing account: '+orphan, async()=>{
 const grant={id:randomUUID(),email:'faculty@example.edu',role:'guide',institute_id:'A',department_id:null};
 const user={email:grant.email,id:randomUUID()};
 let profile=null;
 const admin={
  from(table){
   let row=table==='role_grants'?grant:profile;
   return {select(){return this},eq(k,v){if(row?.[k]!==v)row=null;return this},maybeSingle(){return {data:row}},
    insert(value){assert.equal(profile,null);profile=value;return {error:null}}};
  },
  auth:{admin:{
   createUser(){return orphan?{data:{user:null},error:{code:'email_exists'}}:{data:{user}}},
   listUsers(){return {data:{users:[{email:'other@example.edu'},user]}}}
  }},
  rpc(name,args){return {data:args.p_guide===user.id}}
 };
 assert.equal(await resolveGuide(admin,'grant:'+grant.id,'A','D'),user.id);
 assert.equal(profile.id,user.id);
 assert.equal(profile.role,'guide');
});
