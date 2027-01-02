on run argv
    set sourceFile to POSIX file (item 1 of argv) as alias
    set pdfFile to item 2 of argv
    set docName to name of (info for sourceFile)
    tell application id "com.microsoft.Word"
        with timeout of 110 seconds
            if exists document docName then error "工作副本已经打开"
            try
                open sourceFile confirm conversions false read only true add to recent files false
                set workingDoc to document docName
                repaginate workingDoc
                set numPages to compute statistics workingDoc statistic statistic pages
                save as workingDoc file name pdfFile file format format PDF add to recent files false
                if exists document docName then close document docName saving no
                return (version as string) & tab & (numPages as string)
            on error reason number n
                try
                    if exists document docName then close document docName saving no
                end try
                error reason number n
            end try
        end timeout
    end tell
end run
