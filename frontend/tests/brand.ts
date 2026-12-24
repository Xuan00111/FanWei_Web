import { expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'

export async function checkLogo(page:Page, selector:string, name='Sendex 360'){
  const mark=page.locator(selector)
  await expect(mark).toBeVisible()
  await expect(mark).toHaveAttribute('alt',name)
  const {src,width,height,ratio}=await mark.evaluate(async (img:HTMLImageElement)=>{
    await img.decode()
    const rect=img.getBoundingClientRect()
    return {src:img.src,width:img.naturalWidth,height:img.naturalHeight,ratio:rect.width/rect.height}
  })
  expect([width,height]).toEqual([846,242])
  expect(Math.abs(ratio-width/height)).toBeLessThan(.04)
  expect(createHash('sha256').update(Buffer.from(src.split(',')[1],'base64')).digest('hex'))
    .toBe('9dc39781b105564ce0c76504657b1d80ae53c8baa6c4ce88de1b16dcadc13bc4')
}
