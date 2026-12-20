const fallbackCopy = (text: string): boolean => {
    try {
        const temp = document.createElement('textarea')
        temp.value = text
        temp.setAttribute('readonly', '')
        temp.style.position = 'fixed'
        temp.style.top = '-9999px'
        temp.style.left = '-9999px'
        document.body.appendChild(temp)
        temp.select()
        const ok = document.execCommand('copy')
        temp.parentNode?.removeChild(temp)
        return Boolean(ok)
    } catch {
        return false
    }
}

export const copyText = async (text: string): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text)
            return true
        } catch {
            return fallbackCopy(text)
        }
    }
    return fallbackCopy(text)
}
