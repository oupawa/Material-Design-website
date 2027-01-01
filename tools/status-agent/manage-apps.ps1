# Run locally on demand. No network or credentials are needed by this editor.
param([string]$ConfigPath = (Join-Path $PSScriptRoot 'rules.json'))

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'foreground-apps.ps1')
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

$base = @{}
$config = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($prop in $config.apps.PSObject.Properties) { $base[$prop.Name] = $prop.Value }
$extraPath = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $ConfigPath).Path) 'foreground-apps.json'
$version = [IO.File]::GetLastWriteTimeUtc($extraPath)
$extra = if ([IO.File]::Exists($extraPath)) { Read-SonettoAppMap $extraPath } else { @{} }
$common = Read-SonettoAppMap (Join-Path $PSScriptRoot 'common-apps.json')
$categories = [ordered]@{
  game = '游戏'; coding = '开发'; browser = '浏览器'; music = '音乐'; creative = '影音创作'
  writing = '办公与笔记'; chat = '交流'; system = '系统'; other = '其他'
}

$window = [Windows.Forms.Form]::new()
$window.Text = 'Sonetto  ·  前台应用管理'
$window.Font = [Drawing.Font]::new('Microsoft YaHei UI', 10)
$window.ClientSize = [Drawing.Size]::new(850, 590)
$window.MinimumSize = [Drawing.Size]::new(730, 500)
$window.StartPosition = 'CenterScreen'
$window.AutoScaleMode = 'Dpi'

$help = [Windows.Forms.Label]::new()
$help.SetBounds(20, 14, 810, 56)
$help.Anchor = 'Top, Left, Right'
$help.Text = "勾选后，网站会公开你填写的名称和类别，并统计使用时长。取消勾选可停止后续显示。" + [Environment]::NewLine +
  '新规则只匹配前台进程。原有规则在 rules.json 中管理，历史统计会保留。'
$window.Controls.Add($help)

$caption = [Windows.Forms.Label]::new()
$caption.SetBounds(20, 77, 144, 28)
$caption.Text = '查找进程或名称'
$window.Controls.Add($caption)
$filter = [Windows.Forms.TextBox]::new()
$filter.SetBounds(172, 72, 658, 32)
$filter.Anchor = 'Top, Left, Right'
$window.Controls.Add($filter)

$grid = [Windows.Forms.DataGridView]::new()
$grid.SetBounds(20, 114, 810, 396)
$grid.Anchor = 'Top, Bottom, Left, Right'
$grid.RowHeadersVisible = $false
$grid.AllowUserToAddRows = $false
$grid.AllowUserToDeleteRows = $false
$grid.AllowUserToResizeRows = $false
$grid.AutoSizeColumnsMode = 'Fill'
$grid.RowTemplate.Height = 32
$grid.ColumnHeadersHeight = 34
$grid.BackgroundColor = [Drawing.SystemColors]::Window
$grid.EditMode = 'EditOnEnter'
$check = [Windows.Forms.DataGridViewCheckBoxColumn]::new()
$check.HeaderText = '公开'
$check.FillWeight = 47
[void]$grid.Columns.Add($check)
[void]$grid.Columns.Add('processKey', '进程名')
$grid.Columns[1].FillWeight = 162
[void]$grid.Columns.Add('label', '公开名称')
$grid.Columns[2].FillWeight = 146
$category = [Windows.Forms.DataGridViewComboBoxColumn]::new()
$category.HeaderText = '类别'
$category.FillWeight = 88
foreach ($value in $categories.Values) { [void]$category.Items.Add($value) }
[void]$grid.Columns.Add($category)
[void]$grid.Columns.Add('origin', '来源')
$grid.Columns[4].ReadOnly = $true
$grid.Columns[4].FillWeight = 78
$window.Controls.Add($grid)
$filter.Add_TextChanged({
  $query = $filter.Text.Trim()
  $grid.CurrentCell = $null
  foreach ($row in $grid.Rows) {
    $text = [string]$row.Cells[1].Value + ' ' + $row.Cells[2].Value
    $row.Visible = $text.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
  }
})

function Add-SonettoRow($Key, $Item, [bool]$Enabled, $Origin) {
  $kind = $categories[[string]$Item.category]
  if (-not $kind) { $kind = $categories.other }
  $index = $grid.Rows.Add([object[]]@($Enabled, $Key, $Item.appName, $kind, $Origin))
  $row = $grid.Rows[$index]
  $row.Cells[1].ReadOnly = ($Origin -ne '手动')
  if ($Origin -eq '原有') {
    $row.ReadOnly = $true
    $row.DefaultCellStyle.ForeColor = [Drawing.SystemColors]::GrayText
  }
}

function Add-SonettoOpenApps {
  $known = @{}
  foreach ($row in $grid.Rows) { $known[[string]$row.Cells[1].Value] = $true }
  foreach ($process in [Diagnostics.Process]::GetProcesses()) {
    try {
      if ($process.MainWindowHandle -eq [IntPtr]::Zero) { continue }
      $key = Get-SonettoProcessKey $process.ProcessName
      if ($known.ContainsKey($key) -or $common.ContainsKey($key) -or $base.ContainsKey($key)) { continue }
      $known[$key] = $true
      Add-SonettoRow $key @{ appName = ''; category = 'other' } $false '运行中'
    } catch {
      # Already closed, inaccessible, or a protected system process.
    } finally {
      $process.Dispose()
    }
  }
}

function Save-SonettoSelection {
  [void]$grid.EndEdit()
  if ([IO.File]::GetLastWriteTimeUtc($extraPath) -ne $version) { throw '配置已在别处更改，请重新打开。' }
  $entries = @()
  $seen = @{}
  foreach ($row in $grid.Rows) {
    if ($row.ReadOnly -or -not $row.Cells[0].Value) { continue }
    $line = $row.Index + 1
    try { $key = Get-SonettoProcessKey ([string]$row.Cells[1].Value) }
    catch { throw "第 $line 行需要有效的进程名，不能填写路径、通配符或受保护的系统进程。" }
    if ($seen.ContainsKey($key) -or $base.ContainsKey($key)) { throw "第 $line 行的进程已有规则。" }
    $seen[$key] = $true
    $name = ([string]$row.Cells[2].Value).Trim()
    if (-not $name -or $name.Length -gt 40 -or $name -match '[\\/\x00-\x1F]') {
      throw "请在第 $line 行填写 1 到 40 个字的公开名称，不能包含路径。"
    }
    $kind = $categories.Keys | Where-Object { $categories[$_] -eq $row.Cells[3].Value }
    $entries += @{ process = $key; appName = $name; category = $kind }
  }
  Save-SonettoAppMap $extraPath $entries
}

function Add-SonettoButton($Text, $X, $Width, $Action) {
  $button = [Windows.Forms.Button]::new()
  $button.SetBounds($X, 528, $Width, 42)
  $button.Anchor = 'Bottom, Left'
  $button.Text = $Text
  $button.Add_Click($Action)
  $window.Controls.Add($button)
}
Add-SonettoButton '刷新窗口列表' 20 134 { $filter.Clear(); Add-SonettoOpenApps }
Add-SonettoButton '手动添加' 164 110 {
  $filter.Clear()
  Add-SonettoRow '' @{ appName = ''; category = 'game' } $false '手动'
  $grid.CurrentCell = $grid.Rows[$grid.Rows.Count - 1].Cells[1]
  [void]$grid.Focus()
}
Add-SonettoButton '保存并关闭' 290 134 {
  try {
    Save-SonettoSelection
    $window.Close()
  } catch {
    [void][Windows.Forms.MessageBox]::Show($window, $_.Exception.Message, '未保存')
  }
}
Add-SonettoButton '取消' 434 96 { $window.Close() }

foreach ($key in ($extra.Keys | Sort-Object)) {
  if (-not $base.ContainsKey($key) -and -not $common.ContainsKey($key)) { Add-SonettoRow $key $extra[$key] $true '自定义' }
}
if ($MyInvocation.InvocationName -ne '.') { Add-SonettoOpenApps }
foreach ($key in ($common.Keys | Sort-Object)) {
  if ($base.ContainsKey($key)) { continue }
  $selected = $extra.ContainsKey($key)
  $item = if ($selected) { $extra[$key] } else { $common[$key] }
  Add-SonettoRow $key $item $selected '常用'
}
foreach ($key in ($base.Keys | Sort-Object)) { Add-SonettoRow $key $base[$key] $true '原有' }
if ($MyInvocation.InvocationName -ne '.') {
  try { [void]$window.ShowDialog() } finally { $window.Dispose() }
}
