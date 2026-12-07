import {lazy,Suspense} from 'react';
export default function dynamic(loader:any,options:any={}){const C=lazy(loader);return (props:any)=><Suspense fallback={options.loading?<options.loading/>:null}><C {...props}/></Suspense>}
