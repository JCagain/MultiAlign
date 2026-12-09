import { alignBookParagraphs } from '../src/core/align-paragraphs'
import { splitParagraphs } from '../src/core/paragraphs'
import { detectTitles } from '../src/core/titles'
import type { Book, Version } from '../src/core/types'
import { saveBook } from '../src/vocab-integration/storage-ext'

const DEMO_EN = `Chapter 1 Down the Rabbit-Hole

Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, "and what is the use of a book," thought Alice, "without pictures or conversations?"

So she was considering in her own mind (as well as she could, for the hot day made her feel very sleepy and stupid), whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.

There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, "Oh dear! Oh dear! I shall be late!" (when she thought it over afterwards, it occurred to her that she ought to have wondered at this, but at the time it all seemed quite natural); but when the Rabbit actually took a watch out of its waistcoat-pocket, and looked at it, and then hurried on, Alice started to her feet, for it flashed across her mind that she had never before seen a rabbit with either a waistcoat-pocket, or a watch to take out of it, and burning with curiosity, she ran across the field after it, and fortunately was just in time to see it pop down a large rabbit-hole under the hedge.

Chapter 2 The Pool of Tears

"Curiouser and curiouser!" cried Alice (she was so much surprised, that for the moment she quite forgot how to speak good English); "now I'm opening out like the largest telescope that ever was! Good-bye, feet!" (for when she looked down at her feet, they seemed to be almost out of sight, they were getting so far off).

Just then her head struck against the roof of the hall: in fact she was now more than nine feet high, and she at once took up the little golden key and hurried off to the garden door.`

const DEMO_ZH = `第一章 掉进兔子洞

爱丽丝坐在河岸边姐姐的身旁，渐渐觉得很厌倦，她无事可做。一两次她偷看了一下姐姐正在读的书，可书里既没有图画也没有对话。“没有图画也没有对话的书有什么用呢？”爱丽丝心想。

天气很热，晒得她又困又笨，但她还是在心里盘算着，编一个雏菊花环的乐趣是否抵得上起身去采摘雏菊的麻烦。就在这时，一只长着粉红眼睛的白兔从她身边跑过。

这本来也没什么特别稀奇的；爱丽丝听见兔子自言自语地说“天哪！天哪！我要迟到了！”也并不觉得有多么古怪（事后回想起来，她觉得自己当时本该对此感到惊讶才对，可那时这一切似乎都再自然不过了）。然而，当兔子居然从背心口袋里掏出一块怀表看了看，又急匆匆地往前跑时，爱丽丝一下子跳了起来——她脑海里猛然闪过一个念头：她以前可从未见过有背心口袋、还能从里面掏出怀表的兔子！强烈的好奇心驱使着她穿过田野追了过去，幸好刚好赶上看见它钻进了树篱下的一个大兔子洞里。

第二章 眼泪池

“越来越奇特，越来越古怪了！”爱丽丝叫道（她惊讶极了，一时间竟忘了该怎么说体面的英语）。“我现在像一架世上最大的望远镜一样越拉越长啦！再见了，双脚！”（因为她低头看自己的双脚时，它们已经离得那么远，几乎看不见了。）

就在这时，她的头撞到了大厅的天花板上。事实上，她现在已经超过九英尺高了。于是她立刻拿起那把小金钥匙，急匆匆地朝花园门跑去。`

export async function loadDemoBook(): Promise<Book> {
  const versions: Version[] = [
    {
      id: crypto.randomUUID(),
      lang: 'en',
      label: 'English Original',
      sourceName: 'alice-en.txt',
      sourceType: 'txt'
    },
    {
      id: crypto.randomUUID(),
      lang: 'zh-Hans',
      label: '简体中文',
      sourceName: 'alice-zh.txt',
      sourceType: 'txt'
    }
  ]

  const parasEn = splitParagraphs(DEMO_EN)
  const parasZh = splitParagraphs(DEMO_ZH)

  const aligned = alignBookParagraphs(
    versions,
    [parasEn, parasZh],
    [detectTitles(parasEn), detectTitles(parasZh)]
  )

  const now = Date.now()
  const book: Book = {
    id: crypto.randomUUID(),
    title: 'Alice in Wonderland（演示节选）',
    versions,
    defaultRefVersionId: versions[1].id,
    segments: aligned.segments,
    chapters: aligned.chapters,
    warnings: aligned.warnings,
    createdAt: now,
    updatedAt: now
  }

  await saveBook(book)
  return book
}
