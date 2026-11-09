import { ObjectId } from 'mongodb';
import { sensitiveFields,indexedSensitiveFields } from './policy.js';
import { ensure } from '../lib/errors.js';

export const clone=value=>Array.isArray(value)?value.map(clone):value && Object.getPrototypeOf(value)===Object.prototype?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,clone(item)])):value;
export const getPath=(value,field)=>field.split('.').reduce((item,key)=>item?.[key],value);
export function setPath(value,field,item) {const keys=field.split('.');let parent=value;for(const key of keys.slice(0,-1)) parent=parent[key] ||= {};parent[keys.at(-1)]=item;}
const indexField=field=>'__privateIndexes.'+field;

// Aplica el cifrado a los campos personales al guardar y los recupera al leer.
export function privacyCodec(collection,protector) {
  const fields=sensitiveFields[collection] || [],indexed=indexedSensitiveFields[collection] || [];
  function encode(document) {
    const value=clone(document);
    for(const field of fields) {
      const item=getPath(value,field);
      if(item!==undefined && item!==null) {
        if(indexed.includes(field) && !protector.isEncrypted(item)) setPath(value,indexField(field),protector.lookup(item,collection,field));
        setPath(value,field,protector.encrypt(item,collection,value._id,field));
      }
    }
    return value;
  }
  function decode(document) {
    if(!document) return document;
    const value=clone(document);
    for(const field of fields) {const item=getPath(value,field);if(item!==undefined) setPath(value,field,protector.decrypt(item,collection,value._id,field));}
    delete value.__privateIndexes;return value;
  }
  function filter(query={}) {
    const clauses=[];
    for(const [field,item] of Object.entries(query)) {
      if(['$and','$or','$nor'].includes(field)) {clauses.push({[field]:item.map(filter)});continue;}
      if(!indexed.includes(field)) {clauses.push({[field]:item});continue;}
      const direct=typeof item==='string' || item===null;
      const operator=direct?'$eq':Object.keys(item)[0],value=direct?item:item[operator];
      if(operator==='$exists') {clauses.push({[field]:item});continue;}
      ensure(['$eq','$ne','$in','$nin'].includes(operator),400,'PROTECTED_QUERY_UNSUPPORTED','La búsqueda sobre datos personales debe realizarse con el contrato autorizado.');
      const blind=Array.isArray(value)?value.map(entry=>protector.lookup(entry,collection,field)):protector.lookup(value,collection,field);
      const indexedQuery={[indexField(field)]:operator==='$eq'?blind:{[operator]:blind}};
      const legacyQuery={$and:[{[indexField(field)]:{$exists:false}},{[field]:item}]};
      clauses.push({$or:[{$and:[{[indexField(field)]:{$exists:true}},indexedQuery]},legacyQuery]});
    }
    return clauses.length===1?clauses[0]:clauses.length?{$and:clauses}:{};
  }
  function assignments(update,recordId) {
    const result=clone(update);
    for(const operation of ['$set','$setOnInsert']) if(result[operation]) for(const [key,value] of Object.entries(result[operation])) {
      for(const field of fields) {
        if(key===field) {
          result[operation][key]=protector.encrypt(value,collection,recordId,field);
          if(indexed.includes(field) && value!=null) result[operation][indexField(field)]=protector.lookup(value,collection,field);
        } else if(field.startsWith(key+'.') && value && typeof value==='object') {
          const rest=field.slice(key.length+1),item=getPath(value,rest);
          if(item!==undefined) setPath(result[operation][key],rest,protector.encrypt(item,collection,recordId,field));
        } else ensure(!key.startsWith(field+'.'),400,'PROTECTED_PARTIAL_UPDATE','Actualiza el dato personal completo mediante su servicio.');
      }
    }
    for(const field of indexed) if(result.$unset?.[field]!==undefined) {result.$unset[indexField(field)]='';}
    return result;
  }
  const touches=update=>Object.entries(update).some(([operation,values])=>['$set','$setOnInsert','$unset'].includes(operation) && Object.keys(values).some(key=>fields.some(field=>key===field || key.startsWith(field+'.') || field.startsWith(key+'.'))));
  return {encode,decode,filter,assignments,touches,fields,indexed};
}

// Aplica la protección de datos al consultar y guardar las colecciones de MongoDB.
export function protectedDatabase(raw,protector) {
  const db=new Proxy(raw,{get(target,key){
    if(key==='privacyProtector') return protector;
    if(key!=='collection') return typeof target[key]==='function'?target[key].bind(target):target[key];
    return name=>{
      const collection=raw.collection(name),codec=privacyCodec(name,protector);
      if(!codec.fields.length) return collection;
      function mappedError(error) {if(error.code===11000 && error.keyPattern) error.keyPattern=Object.fromEntries(Object.entries(error.keyPattern).map(([key,value])=>[key.replace(/^__privateIndexes\./,''),value]));throw error;}
      function optionsForRead(options={}) {
        const value={...options};
        if(options.projection?._id===0) {value.projection={...options.projection};delete value.projection._id;}
        return value;
      }
      const decode=(value,options)=>{const result=codec.decode(value);if(result && options?.projection?._id===0) delete result._id;return result;};
      async function update(method,query,values,options={}) {
        if(!codec.touches(values)) {const result=await collection[method](codec.filter(query),values,options).catch(mappedError);return method==='findOneAndUpdate'?decode(result,options):result;}
        if(method==='updateMany') {
          const ids=await collection.find(codec.filter(query),{projection:{_id:1},session:options.session}).toArray();let modifiedCount=0;
          for(const {_id} of ids) modifiedCount+=(await update('updateOne',{$and:[query,{_id}]},values,{...options,upsert:false})).modifiedCount;
          return {acknowledged:true,matchedCount:ids.length,modifiedCount};
        }
        const existing=await collection.findOne(codec.filter(query),{projection:{_id:1},session:options.session});
        const recordId=existing?._id || query._id || new ObjectId();
        const assignments=codec.assignments(values,recordId);
        if(!existing && options.upsert) {assignments.$setOnInsert ||= {};assignments.$setOnInsert._id=recordId;}
        const result=await collection[method](codec.filter(query),assignments,options).catch(mappedError);
        return method==='findOneAndUpdate'?decode(result,options):result;
      }
      const handlers={
        async insertOne(document,options) {document._id ??= new ObjectId();return collection.insertOne(codec.encode(document),options).catch(mappedError);},
        async insertMany(documents,options) {for(const document of documents) document._id ??= new ObjectId();return collection.insertMany(documents.map(codec.encode),options).catch(mappedError);},
        async findOne(query,options) {return decode(await collection.findOne(codec.filter(query),optionsForRead(options)),options);},
        find(query,options) {
          const cursor=collection.find(codec.filter(query),optionsForRead(options));
          const wrapped=new Proxy(cursor,{get(target,key){
            if(key==='toArray') return async()=> (await target.toArray()).map(value=>decode(value,options));
            if(key==='next' || key==='tryNext') return async()=>decode(await target[key](),options);
            if(key===Symbol.asyncIterator) return async function*(){for await(const value of target) yield decode(value,options);};
            if(typeof target[key]!=='function') return target[key];
            return (...args)=>{const result=target[key](...args);return result===target?wrapped:result;};
          }});return wrapped;
        },
        countDocuments:(query,options)=>collection.countDocuments(codec.filter(query),options),
        deleteOne:(query,options)=>collection.deleteOne(codec.filter(query),options),deleteMany:(query,options)=>collection.deleteMany(codec.filter(query),options),
        updateOne:(query,value,options)=>update('updateOne',query,value,options),updateMany:(query,value,options)=>update('updateMany',query,value,options),findOneAndUpdate:(query,value,options)=>update('findOneAndUpdate',query,value,options),
        createIndex(keys,options) {const mapped=Object.fromEntries(Object.entries(keys).map(([key,value])=>[codec.indexed.includes(key)?indexField(key):key,value]));return collection.createIndex(mapped,{...options,...(Object.keys(keys).some(key=>codec.indexed.includes(key))?{sparse:true}:{})});},
        async replaceOne(query,value,options={}) {const existing=await collection.findOne(codec.filter(query),{projection:{_id:1},session:options.session});value._id ??= existing?._id || query._id || new ObjectId();return collection.replaceOne(codec.filter(query),codec.encode(value),options).catch(mappedError);}
      };
      return new Proxy(collection,{get(target,key){
        if(handlers[key]) return handlers[key];
        ensure(!['bulkWrite','aggregate','distinct','findOneAndReplace'].includes(key),400,'PROTECTED_OPERATION_UNSUPPORTED','Utiliza el repositorio de datos personales autorizado.');
        return typeof target[key]==='function'?target[key].bind(target):target[key];
      }});
    };
  }});return db;
}
