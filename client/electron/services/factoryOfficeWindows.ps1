$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$engine = $env:FACTORY_OFFICE_ENGINE
$ids = @{
    word = @('Word.Application')
    wps = @('KWPS.Application', 'WPS.Application')
}

if ($engine -eq 'detect') {
    foreach ($key in @('word','wps')) {
        foreach ($id in $ids[$key]) {
            if ([type]::GetTypeFromProgID($id)) {
                Write-Output $key
                break
            }
        }
    }
    exit 0
}

$source = $env:FACTORY_OFFICE_DOCX
$target = $env:FACTORY_OFFICE_PDF
$app = $null
$docs = $null
$doc = $null
$process = if ($engine -eq 'word') { 'WINWORD' } else { 'wps' }
$alreadyRunning = [bool](Get-Process -Name $process -ErrorAction SilentlyContinue)
$ownsApp = $false
try {
    foreach ($id in $ids[$engine]) {
        try { $app = New-Object -ComObject $id; break } catch {}
    }
    if ($null -eq $app) { throw '无法启动文档程序，请检查桌面版 Office 的 COM 注册。' }
    $docs = $app.Documents
    # Some WPS editions share one application even when created via COM.
    $ownsApp = $docs.Count -eq 0 -and !$alreadyRunning
    if ($ownsApp) {
        try { $app.AutomationSecurity = 3 } catch {}
        try { $app.DisplayAlerts = 0 } catch {}
        try { $app.Visible = $false } catch {}
    }
    $doc = $docs.Open($source, $false, $true, $false)
    $info = @{ version = [string]$app.Version }
    try { [void]$doc.Repaginate() } catch {
        if ($engine -eq 'word') { throw }
    }
    try {
        $count = [int]$doc.ComputeStatistics(2)
        if ($count -gt 0) { $info.pages = $count }
    } catch {}
    try {
        [void]$doc.ExportAsFixedFormat($target, 17)
    } catch {
        if ($engine -ne 'wps' -or (Test-Path -LiteralPath $target)) { throw }
        # Compatibility with WPS versions that expose only SaveAs for PDF.
        [void]$doc.SaveAs($target, 17)
    }
    if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Office 未写入 PDF 文件。' }
    ConvertTo-Json -InputObject $info -Compress
} finally {
    if ($null -ne $doc) {
        try { [void]$doc.Close(0) } catch {}
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc)
    }
    if ($ownsApp -and $docs.Count -eq 0) {
        try { [void]$app.Quit(0) } catch {}
    }
    if ($null -ne $docs) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($docs) }
    if ($null -ne $app) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) }
}
