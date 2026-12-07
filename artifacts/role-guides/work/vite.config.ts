import {defineConfig} from 'vite';
import path from 'node:path';
const root=process.cwd(),work=path.join(root,'artifacts/role-guides/work');
export default defineConfig({root:work,publicDir:path.join(root,'public'),resolve:{alias:[...['@/hooks/useAuth','@/hooks/useRole','@/hooks/useNotifications','@/lib/supabase/client','next/navigation'].map(find=>({find,replacement:path.join(work,'mock.tsx')})),{find:'next/link',replacement:path.join(work,'link.tsx')},{find:'next/dynamic',replacement:path.join(work,'dynamic.tsx')},{find:'@',replacement:root}]},oxc:{jsx:{runtime:'automatic'}},define:{'process.env':JSON.stringify({NODE_ENV:'development'})},server:{host:'127.0.0.1',port:4180,strictPort:true,fs:{allow:[root]}}});
