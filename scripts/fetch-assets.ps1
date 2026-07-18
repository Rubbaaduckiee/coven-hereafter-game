# Downloads public-domain artwork for Arcana from Wikimedia Commons.
# - 78 Rider-Waite-Smith tarot scans (published 1909, public domain)
# - collage props (museum textiles, herbarium sheets, postcards, etc.)
# Throttled: Commons 429s aggressive clients. Idempotent: existing files skipped.

$ErrorActionPreference = 'Continue'
$UA = 'ArcanaLocalGame/0.2 (personal offline hobby project)'
$assets = Join-Path $PSScriptRoot '..\docs\assets'
$cardsDir = Join-Path $assets 'cards'
$propsDir = Join-Path $assets 'props'
New-Item -ItemType Directory -Force $cardsDir | Out-Null
New-Item -ItemType Directory -Force $propsDir | Out-Null

$items = New-Object System.Collections.ArrayList

function Queue($title, $rel, $width) {
  [void]$items.Add(@{ title = $title; out = (Join-Path $assets $rel); width = $width })
}

# ── Major Arcana ─────────────────────────────────────────────────────────
$majors = @(
  'RWS_Tarot_00_Fool.jpg','RWS_Tarot_01_Magician.jpg','RWS_Tarot_02_High_Priestess.jpg',
  'RWS_Tarot_03_Empress.jpg','RWS_Tarot_04_Emperor.jpg','RWS_Tarot_05_Hierophant.jpg',
  'RWS_Tarot_06_Lovers.jpg','RWS_Tarot_07_Chariot.jpg','RWS_Tarot_08_Strength.jpg',
  'RWS_Tarot_09_Hermit.jpg','RWS_Tarot_10_Wheel_of_Fortune.jpg','RWS_Tarot_11_Justice.jpg',
  'RWS_Tarot_12_Hanged_Man.jpg','RWS_Tarot_13_Death.jpg','RWS_Tarot_14_Temperance.jpg',
  'RWS_Tarot_15_Devil.jpg','RWS_Tarot_16_Tower.jpg','RWS_Tarot_17_Star.jpg',
  'RWS_Tarot_18_Moon.jpg','RWS_Tarot_19_Sun.jpg','RWS_Tarot_20_Judgement.jpg','RWS_Tarot_21_World.jpg'
)
for ($i = 0; $i -lt 22; $i++) { Queue $majors[$i] ("cards\major-$i.jpg") 300 }

# ── Minor Arcana (Cups01..Pents14) ───────────────────────────────────────
$suitFiles = @{ cups = 'Cups'; swords = 'Swords'; wands = 'Wands'; pentacles = 'Pents' }
foreach ($suit in $suitFiles.Keys) {
  for ($r = 1; $r -le 14; $r++) {
    $num = '{0:00}' -f $r
    Queue ("$($suitFiles[$suit])$num.jpg") ("cards\$suit-$r.jpg") 300
  }
}

# ── Collage props ────────────────────────────────────────────────────────
Queue 'Shawl MET 115228.jpg'                                                      'props\shawl.jpg'     1400
Queue 'Shawl from Paisley, Scotland, c. 1850-1875, Honolulu Museum of Art 5682.1.JPG' 'props\shawl2.jpg' 1200
Queue 'Window in fishing hut in Rixö boat club.jpg'                               'props\curtain.jpg'   1400
Queue 'Neuchâtel Herbarium - Lavandula angustifolia - NEU000100330.jpg'           'props\herb1.jpg'     900
Queue 'Neuchâtel Herbarium - Lavandula angustifolia - NEU000100331.jpg'           'props\herb2.jpg'     900
Queue 'Amethyst Druse.jpg'                                                        'props\amethyst.jpg'  700
Queue 'Apothecary glass vials 01.jpg'                                             'props\bottles.jpg'   900
Queue 'Apothecary bottle used for scurvy-grass water Wellcome L0036652.jpg'       'props\bottle2.jpg'   500
Queue 'A Candle in the Dark.jpeg'                                                 'props\candle.jpg'    700
Queue 'Calgary Herald Front Page 1905-11-09.jpg'                                  'props\news1.jpg'     1100
Queue 'Cowichan Leader Newspaper, 1905.png'                                       'props\news2.png'     1100
Queue 'Wickford Junction 1908 postcard.jpg'                                       'props\postcard1.jpg' 800
Queue 'Generic Postcard from Valparaiso University, 1908 - Valparaiso, Indiana (4200467290).jpg' 'props\postcard2.jpg' 800
Queue 'Atlas map of Knox County, Illinois - DPLA - d6f038f0bbb8d1af442444ad2444d282 (page 72).jpg' 'props\map1.jpg' 1100

# ── Hands (photo cutouts, PNG transparency hoped) ────────────────────────
Queue 'Right Hand Palm.png'                          'props\hand-palm-r.png' 500
Queue 'Left Hand of a Female Human.png'              'props\hand-female-l.png' 500
Queue 'Hand of a Human Male.png'                     'props\hand-male.png' 500
Queue 'Hand of a Teenage Boy.png'                    'props\hand-teen.png' 500
Queue 'Marcosticks-Human hand-Wide-open Flat Palm.png' 'props\hand-flat.png' 500

# ── Download loop ────────────────────────────────────────────────────────
$ok = 0; $skip = 0; $fail = @()
foreach ($it in $items) {
  if ((Test-Path $it.out) -and ((Get-Item $it.out).Length -gt 1500)) { $skip++; continue }
  $url = 'https://commons.wikimedia.org/wiki/Special:FilePath/' + [uri]::EscapeDataString($it.title) + '?width=' + $it.width
  $done = $false
  for ($try = 1; $try -le 3 -and -not $done; $try++) {
    try {
      Invoke-WebRequest -Uri $url -OutFile $it.out -UserAgent $UA -MaximumRedirection 6 -UseBasicParsing -TimeoutSec 45
      if ((Test-Path $it.out) -and ((Get-Item $it.out).Length -gt 1500)) {
        $ok++; $done = $true
        Write-Output ("OK   " + $it.title)
      } else { throw 'tiny or missing file' }
    } catch {
      $msg = $_.Exception.Message
      if ($msg -match '429' -and $try -lt 3) {
        Write-Output ("429  " + $it.title + " — cooling off 30s (try $try)")
        Start-Sleep -Seconds 30
      } elseif ($try -lt 3) {
        Start-Sleep -Seconds 5
      } else {
        $fail += ($it.title + ' :: ' + $msg)
        Write-Output ("FAIL " + $it.title + " :: " + $msg)
      }
    }
  }
  Start-Sleep -Milliseconds 1700
}

Write-Output ""
Write-Output ("Done. downloaded=$ok skipped=$skip failed=$($fail.Count)")
$fail | ForEach-Object { Write-Output ("  FAILED: " + $_) }
