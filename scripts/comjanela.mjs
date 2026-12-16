// Scripts que precisam de janela de verdade na tela (navegador com janela, kiosk): no Windows (o PC de quem usa) não
// rodam, para nenhuma janela aparecer na tela nem roubar o foco. O lugar deles é o CI (Linux com xvfb). Mesma regra e
// mesma variável do scripts/run-tests.mjs: TESTES_COM_JANELA=1 roda mesmo assim. Importe antes de tudo.
if (process.platform === 'win32' && process.env.TESTES_COM_JANELA !== '1') {
  console.log(`pulado no Windows: ${process.argv[1]?.split(/[\\/]/).pop()} abre janela na tela (o CI roda; TESTES_COM_JANELA=1 roda aqui mesmo assim)`);
  process.exit(0);
}
