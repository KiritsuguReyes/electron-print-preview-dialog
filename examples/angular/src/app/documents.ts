export const INVOICE = `<!doctype html>
<style>
  @page { margin: 15mm }
  body { font-family: sans-serif; color: #222 }
  h1 { margin: 0; color: #1a56db }
  table { width: 100%; margin-top: 24px; border-collapse: collapse }
  th, td { padding: 10px; border-bottom: 1px solid #ddd; text-align: left }
  th { background: #eef2ff }
</style>
<h1>Invoice #1024</h1>
<p>Acme Inc. · 42 Example Street</p>
<table>
  <tr><th>Item</th><th>Qty</th><th>Price</th></tr>
  <tr><td>Espresso beans, 1 kg</td><td>2</td><td>$36.00</td></tr>
  <tr><td>Ceramic cup</td><td>4</td><td>$28.00</td></tr>
</table>`;

export const RECEIPT = `<!doctype html>
<style>
  @page { margin: 2mm }
  body { margin: 0; font: 13px monospace }
  h1 { font-size: 16px; text-align: center }
  p { display: flex; justify-content: space-between; margin: 4px 0 }
</style>
<h1>ACME COFFEE</h1>
<p><span>1 x Latte</span><span>$4.50</span></p>
<p><span>2 x Croissant</span><span>$6.00</span></p>
<p><b>Total</b><b>$10.50</b></p>`;
