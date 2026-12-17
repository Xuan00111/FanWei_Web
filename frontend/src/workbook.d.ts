export type Sheet = {name:string;rows:(string|number)[][];lineNumbers?:number[]}
export function readSheets(file: File):Promise<Sheet[]>
