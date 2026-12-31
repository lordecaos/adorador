"use strict";
// Roda o electron-builder para gerar o instalador NSIS x64.
// Sem certificado de assinatura: desliga a descoberta automática de
// certificado para o build não tentar assinar no CI.
// "--publish never": sem isso, no CI o electron-builder tenta publicar
// no GitHub Releases e falha por falta de GH_TOKEN, mesmo com o
// instalador já gerado. Quem publica é o workflow (artifact/release).
// Se falhar, emite ::error:: com o fim do log para o erro aparecer
// nas anotações públicas do GitHub Actions.
const { spawn } = require("child_process");
const path = require("path");

const cli = path.join(
  __dirname,
  "..",
  "node_modules",
  "electron-builder",
  "cli.js"
);
const child = spawn(
  process.execPath,
  [cli, "--win", "nsis", "--x64", "--publish", "never"],
  {
    stdio: ["inherit", "pipe", "pipe"],
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" },
  }
);

let tail = "";
function forward(chunk, stream) {
  stream.write(chunk);
  tail = (tail + chunk.toString()).slice(-6000);
}
child.stdout.on("data", (c) => forward(c, process.stdout));
child.stderr.on("data", (c) => forward(c, process.stderr));
child.on("error", (err) => {
  console.log(`::error::Falha ao iniciar electron-builder: ${err.message}`);
  process.exit(1);
});
child.on("close", (code) => {
  if (code !== 0) {
    const msg = tail
      .slice(-1800)
      .replace(/%/g, "%25")
      .replace(/\r/g, "%0D")
      .replace(/\n/g, "%0A");
    console.log(`::error::electron-builder falhou (codigo ${code}): ${msg}`);
  }
  process.exit(code == null ? 1 : code);
});
