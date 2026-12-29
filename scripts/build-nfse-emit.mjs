// Junta a função "nfse-emit" num arquivo só, para colar no editor do Supabase.
// Assim o XML e as conferências são os mesmos da tela, sem código repetido.
// Uso: npm run build:nfse-emit
import { build } from "rolldown";

const file = "supabase/functions/nfse-emit/index.ts";

await build({
  input: "supabase/nfse-emit-src/main.ts",
  external: /^npm:/,
  platform: "neutral",
  output: {
    file,
    format: "esm",
    banner: `// @ts-nocheck
// ARQUIVO GERADO: não edite aqui. O código de trabalho fica em
// supabase/nfse-emit-src/ e o gerador do XML em src/utils/nfseXml.ts.
// Para gerar de novo: npm run build:nfse-emit
//
// Como publicar: Supabase > Edge Functions > Deploy a new function > Via Editor,
// nome "nfse-emit", colar este arquivo inteiro e clicar em Deploy.
// Não precisa de Secret novo: usa a mesma chave da função "nfse-certificate".`
  }
});

console.log(`Gerado: ${file}`);
