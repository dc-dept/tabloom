/** 拿掉時刻再找：09:35:06.977775 剛好含有 7777，不是薪資外洩。只拿掉完整的時刻，其他數字都還在。 */
export const timeless = (text: string) => text.replace(/\b\d\d:\d\d:\d\d\.\d{1,6}(?!\d)|(?<=T)\d\d:\d\d:\d\d\.\d{1,6}(?!\d)/g, '')
