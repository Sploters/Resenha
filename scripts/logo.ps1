# Gera todos os ícones do Resenha a partir da logo (docs/marca, desenhada pelo usuário). Rodar de novo só se a logo mudar:
#   powershell -ExecutionPolicy Bypass -File scripts/logo.ps1
# - site (PWA): public/icons/icon-*.png, icon-maskable-*.png e apple-touch-icon.png a partir de Resenha.png (fundo cheio; a boca
#   fica dentro da área segura do "maskable"); favicon-32/48.png a partir de Resenha-Rounded.png; badge-96.png (selo dos avisos
#   do navegador: o Android usa só a silhueta) a partir de Resenha-White.png
# - prévia de link: public/og-resenha.jpg (1200x630), a boca e o nome sobre o amarelo
# - Android: ic_launcher (Resenha.png), ic_launcher_round (Resenha-Rounded.png), ícone adaptável (fundo #FFE400 e, na frente,
#   só a boca: o quadrado de 720 px ocupa os 72 dp do meio dos 108 dp, então a boca cai na zona segura), splash.png (a boca no
#   meio, sobre o amarelo) e ic_aviso.png (silhueta branca da boca, ícone pequeno dos avisos)
# - desktop: desktop/build/icon.png e icon.ico (16 a 256) a partir de Resenha-Rounded.png; splash.bmp do portátil; bandeja:
#   tray.ico (16 a 64) e tray-16/24/32.png com @2x a partir de Resenha-Rounded-White.png
# - botão Resenha da barra lateral do site (public/rail.js) e prévias do ícone (public/settings.js): public/icons/logo-96.png
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.IO; using System.Drawing; using System.Drawing.Imaging; using System.Drawing.Drawing2D;
public static class Logo {
  public static readonly Color Amarelo = Color.FromArgb(255, 0xFF, 0xE4, 0x00);
  public static Bitmap Load(string p) { using (var b = new Bitmap(p)) { var c = new Bitmap(b.Width, b.Height, PixelFormat.Format32bppArgb); using (var g = Graphics.FromImage(c)) g.DrawImage(b, 0, 0, b.Width, b.Height); return c; } }
  static Graphics G(Bitmap b) { var g = Graphics.FromImage(b); g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.SmoothingMode = SmoothingMode.HighQuality; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.CompositingQuality = CompositingQuality.HighQuality; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit; return g; }
  static void Draw(Graphics g, Bitmap src, RectangleF dst, Rectangle from) { using (var ia = new ImageAttributes()) { ia.SetWrapMode(WrapMode.TileFlipXY); g.DrawImage(src, Rectangle.Round(dst), from.X, from.Y, from.Width, from.Height, GraphicsUnit.Pixel, ia); } }
  static void Draw(Graphics g, Bitmap src, RectangleF dst) { Draw(g, src, dst, new Rectangle(0, 0, src.Width, src.Height)); }
  // redimensiona (fundo transparente, ou cheio com bg)
  public static Bitmap Scale(Bitmap src, int size, Color? bg = null) { var b = new Bitmap(size, size, PixelFormat.Format32bppArgb); using (var g = G(b)) { g.Clear(bg ?? Color.Transparent); Draw(g, src, new RectangleF(0, 0, size, size)); } return b; }
  static double Cl(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  // só a boca, sem o amarelo: cada pixel = a*amarelo + c*branco + resto*preto (c = B, a = R - B)
  public static Bitmap Boca(Bitmap src) {
    var o = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb);
    for (int y = 0; y < src.Height; y++) for (int x = 0; x < src.Width; x++) {
      var p = src.GetPixel(x, y); double c = p.B / 255.0, a = Cl((p.R - p.B) / 255.0), al = Cl((1 - a - 0.08) / 0.84);
      int v = (int)Math.Round(255 * Cl(1 - a > 0.01 ? c / (1 - a) : 0));
      o.SetPixel(x, y, Color.FromArgb((int)Math.Round(255 * al), v, v, v));
    }
    return o;
  }
  // silhueta branca da boca (preto vira branco opaco; fundo e olho brancos ficam transparentes)
  public static Bitmap Silhueta(Bitmap src) {
    var o = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb);
    for (int y = 0; y < src.Height; y++) for (int x = 0; x < src.Width; x++) {
      var p = src.GetPixel(x, y); double l = (p.R + p.G + p.B) / 765.0, al = Cl((1 - l - 0.05) / 0.9);
      o.SetPixel(x, y, Color.FromArgb((int)Math.Round(255 * al), 255, 255, 255));
    }
    return o;
  }
  public static Rectangle Caixa(Bitmap b) {
    int x0 = b.Width, y0 = b.Height, x1 = -1, y1 = -1;
    for (int y = 0; y < b.Height; y++) for (int x = 0; x < b.Width; x++) if (b.GetPixel(x, y).A > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return new Rectangle(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }
  // desenha a parte "from" de src centrada em (cx, cy), com largura w (mantém a proporção)
  public static void Centro(Graphics g, Bitmap src, Rectangle from, float cx, float cy, float w) { float h = w * from.Height / from.Width; Draw(g, src, new RectangleF(cx - w / 2, cy - h / 2, w, h), from); }
  public static void Png(Bitmap b, string p) { b.Save(p, ImageFormat.Png); }
  // ícone adaptável: canvas de 108 dp; o quadrado original ocupa os 72 dp do meio
  public static Bitmap Frente(Bitmap boca, int px) { var b = new Bitmap(px, px, PixelFormat.Format32bppArgb); using (var g = G(b)) { g.Clear(Color.Transparent); float m = px * 18f / 108f; Draw(g, boca, new RectangleF(m, m, px - 2 * m, px - 2 * m)); } return b; }
  public static Bitmap Splash(Bitmap boca, Rectangle cx, int w, int h) { var b = new Bitmap(w, h, PixelFormat.Format32bppArgb); using (var g = G(b)) { g.Clear(Amarelo); Centro(g, boca, cx, w / 2f, h / 2f, Math.Min(w, h) * 0.34f); } return b; }
  public static Bitmap Aviso(Bitmap sil, Rectangle cx, int px) { var b = new Bitmap(px, px, PixelFormat.Format32bppArgb); using (var g = G(b)) { g.Clear(Color.Transparent); Centro(g, sil, cx, px / 2f, px / 2f, px * 22f / 24f); } return b; }
  public static void Og(Bitmap boca, Rectangle cx, string p) {
    using (var b = new Bitmap(1200, 630, PixelFormat.Format24bppRgb)) using (var g = G(b)) {
      g.Clear(Amarelo);
      FontFamily fam; try { fam = new FontFamily("Segoe UI Black"); } catch { fam = new FontFamily("Segoe UI"); }
      var sf = StringFormat.GenericTypographic; float fs = 150, bw = 360, gap = 56; SizeF s;
      while (true) { using (var f0 = new Font(fam, fs, FontStyle.Regular, GraphicsUnit.Pixel)) s = g.MeasureString("Resenha", f0, 2000, sf); if (bw + gap + s.Width <= 1040 || fs < 60) break; fs -= 6; }
      float x0 = (1200 - (bw + gap + s.Width)) / 2; Centro(g, boca, cx, x0 + bw / 2, 315, bw);
      using (var f = new Font(fam, fs, FontStyle.Regular, GraphicsUnit.Pixel)) using (var br = new SolidBrush(Color.Black)) g.DrawString("Resenha", f, br, x0 + bw + gap, 315 - s.Height / 2, sf);
      var enc = Array.Find(ImageCodecInfo.GetImageEncoders(), e => e.MimeType == "image/jpeg");
      using (var ep = new EncoderParameters(1)) { ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L); b.Save(p, enc, ep); }
    }
  }
  public static void Ico(Bitmap src, string p) { Ico(src, p, new int[] { 16, 20, 24, 32, 40, 48, 64, 128, 256 }); }
  public static void Ico(Bitmap src, string p, int[] s) {
    var imgs = new byte[s.Length][];
    for (int i = 0; i < s.Length; i++) using (var b = Scale(src, s[i])) using (var ms = new MemoryStream()) { b.Save(ms, ImageFormat.Png); imgs[i] = ms.ToArray(); }
    using (var w = new BinaryWriter(File.Create(p))) {
      w.Write((short)0); w.Write((short)1); w.Write((short)s.Length); int off = 6 + 16 * s.Length;
      for (int i = 0; i < s.Length; i++) { w.Write((byte)(s[i] >= 256 ? 0 : s[i])); w.Write((byte)(s[i] >= 256 ? 0 : s[i])); w.Write((byte)0); w.Write((byte)0); w.Write((short)1); w.Write((short)32); w.Write(imgs[i].Length); w.Write(off); off += imgs[i].Length; }
      foreach (var d in imgs) w.Write(d);
    }
  }
  // splash.bmp do portátil (desktop/make-splash.js): 360x260, fundo #1E1F22, ícone de 112 px em y=40 e a barrinha
  public static void Bmp(Bitmap round, string p) {
    using (var b = new Bitmap(360, 260, PixelFormat.Format24bppRgb)) {
      using (var g = G(b)) { g.Clear(Color.FromArgb(0x1E, 0x1F, 0x22)); Draw(g, round, new RectangleF(124, 40, 112, 112)); }
      for (int y = 200; y < 204; y++) for (int x = 100; x < 260; x++) b.SetPixel(x, y, (x - 100) % 53 < 30 ? Color.FromArgb(0x58, 0x65, 0xF2) : Color.FromArgb(0x36, 0x38, 0x3A));
      b.Save(p, ImageFormat.Bmp);
    }
  }
}
'@
$root = Split-Path -Parent $PSScriptRoot
$m = Join-Path $root 'docs\marca'
$quad = [Logo]::Load("$m\Resenha.png"); $round = [Logo]::Load("$m\Resenha-Rounded.png"); $white = [Logo]::Load("$m\Resenha-White.png")
$boca = [Logo]::Boca($quad); $bocaCx = [Logo]::Caixa($boca)
$sil = [Logo]::Silhueta($white); $silCx = [Logo]::Caixa($sil)
function Out-Png($b, $p) { [Logo]::Png($b, $p); $b.Dispose() }
# site
$ic = Join-Path $root 'public\icons'
foreach ($s in 192, 512) { Out-Png ([Logo]::Scale($quad, $s)) "$ic\icon-$s.png"; Out-Png ([Logo]::Scale($quad, $s)) "$ic\icon-maskable-$s.png" }
Out-Png ([Logo]::Scale($quad, 180)) "$ic\apple-touch-icon.png"
Out-Png ([Logo]::Scale($round, 96)) "$ic\logo-96.png"
foreach ($s in 32, 48) { Out-Png ([Logo]::Scale($round, $s)) "$ic\favicon-$s.png" }
Out-Png ([Logo]::Aviso($sil, $silCx, 96)) "$ic\badge-96.png"
# botão Resenha da barra lateral (public/rail.js): a logo quadrada sem o amarelo; branca no normal e no hover (silhueta de
# Resenha-White.png) e preta com o detalhe branco quando selecionado, sobre o fundo #FFE400 (a branca some no amarelo)
Out-Png ([Logo]::Scale($sil, 96)) "$ic\rail-branca-96.png"
Out-Png ([Logo]::Scale($boca, 96)) "$ic\rail-preta-96.png"
[Logo]::Og($boca, $bocaCx, (Join-Path $root 'public\og-resenha.jpg'))
# Android
$res = Join-Path $root 'mobile\android\app\src\main\res'
$dens = @{ 'mdpi' = 1; 'hdpi' = 1.5; 'xhdpi' = 2; 'xxhdpi' = 3; 'xxxhdpi' = 4 }
foreach ($d in $dens.Keys) {
  $f = $dens[$d]; $dir = "$res\mipmap-$d"
  Out-Png ([Logo]::Scale($quad, [int](48 * $f))) "$dir\ic_launcher.png"
  Out-Png ([Logo]::Scale($round, [int](48 * $f))) "$dir\ic_launcher_round.png"
  Out-Png ([Logo]::Frente($boca, [int](108 * $f))) "$dir\ic_launcher_foreground.png"
  $ad = "$res\drawable-$d"; if (-not (Test-Path $ad)) { New-Item -ItemType Directory $ad | Out-Null }
  Out-Png ([Logo]::Aviso($sil, $silCx, [int](24 * $f))) "$ad\ic_aviso.png"
}
foreach ($f in Get-ChildItem -Path $res -Recurse -Filter 'splash.png') {
  $old = [System.Drawing.Image]::FromFile($f.FullName); $w = $old.Width; $h = $old.Height; $old.Dispose()
  Out-Png ([Logo]::Splash($boca, $bocaCx, $w, $h)) $f.FullName
}
# desktop
$db = Join-Path $root 'desktop\build'
Out-Png ([Logo]::Scale($round, 512)) "$db\icon.png"
[Logo]::Ico($round, "$db\icon.ico")
[Logo]::Bmp($round, "$db\splash.bmp")
# bandeja (desktop/main.js buildTray): .ico no Windows (ele escolhe o tamanho pela escala da tela) e PNG com @2x no Linux
$roundWhite = [Logo]::Load("$m\Resenha-Rounded-White.png")
[Logo]::Ico($roundWhite, "$db\tray.ico", [int[]](16, 20, 24, 32, 40, 48, 64))
foreach ($s in 16, 24, 32) { Out-Png ([Logo]::Scale($roundWhite, $s)) "$db\tray-$s.png"; Out-Png ([Logo]::Scale($roundWhite, 2 * $s)) "$db\tray-$s@2x.png" }
$roundWhite.Dispose()
$quad.Dispose(); $round.Dispose(); $white.Dispose(); $boca.Dispose(); $sil.Dispose()
Write-Output "ícones gerados (boca: $bocaCx; silhueta: $silCx)"
