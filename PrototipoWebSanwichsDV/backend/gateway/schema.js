import { readFileSync } from 'node:fs';
const schemaSource=readFileSync(new URL('./schema.graphql',import.meta.url),'utf8');
import { buildSchema, parse, validate, getOperationAST, getNamedType,isListType,isNonNullType } from 'graphql';
import { ensure } from '../lib/errors.js';

export class Schema {
  constructor() {
    this.definition=buildSchema(schemaSource);
  }
  prepare(query,operationName) {
    ensure(typeof query === 'string' && query.length>0 && query.length<=16384,400,'GRAPHQL_QUERY_INVALID','La consulta no tiene un tamaño válido.');
    const document=parse(query,{maxTokens:1000});
    // Revisa que la consulta pida campos existentes y sea una operación de lectura.
    const errors=validate(this.definition,document,undefined,{maxErrors:5});
    ensure(!errors.length,400,'GRAPHQL_QUERY_INVALID','La consulta no corresponde al esquema disponible.');
    const operation=getOperationAST(document,operationName);
    ensure(operation?.operation === 'query',405,'GRAPHQL_READ_ONLY','El BFF solo permite consultas de lectura.');
    const fragments=new Map(document.definitions.filter(node=>node.kind === 'FragmentDefinition').map(node=>[node.name.value,node]));
    let fields=0,roots=0,cost=0;
    // Recorre la consulta para limitar su profundidad, cantidad de campos y costo.
    function walk(set,depth,parentType,maximum=4) {
      ensure(depth<=maximum,400,'GRAPHQL_COMPLEXITY_LIMIT','La consulta supera la profundidad permitida.');
      for (const node of set.selections) {
        if (node.kind === 'FragmentSpread') { walk(fragments.get(node.name.value).selectionSet,depth,parentType,maximum); continue; }
        if (node.kind === 'InlineFragment') { walk(node.selectionSet,depth,parentType,maximum); continue; }
        ensure(!node.name.value.startsWith('__') || node.name.value === '__typename',400,'GRAPHQL_INTROSPECTION_DISABLED','Esta consulta de esquema no está disponible.');
        const field=parentType.getFields?.()[node.name.value],type=field?.type;
        const list=type && isListType(isNonNullType(type)?type.ofType:type);
        cost+=depth===1 || list ? 5 : 1;
        ensure(cost<=50,400,'GRAPHQL_COST_LIMIT','La consulta supera el presupuesto de 50 puntos.');
        fields++; if (depth===1) roots++;
        ensure(fields<=100 && roots<=8,400,'GRAPHQL_COMPLEXITY_LIMIT','La consulta supera el límite de campos permitido.');
        if (node.selectionSet) walk(node.selectionSet,depth+1,getNamedType(type),depth===1 && node.name.value==='orderSummary'?3:maximum);
      }
    }
    walk(operation.selectionSet,1,this.definition.getQueryType());
    return document;
  }
}
