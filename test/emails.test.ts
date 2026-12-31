import { expect, test } from 'vitest'
import { readEmails, typedSoFar, wrongText } from '../shared/emails.ts'

test.each<[string, string[], string[]]>([
  ['a1@example.com, a3@example、a4@example.com', ['a1@example.com', 'a4@example.com'], ['a3@example']],
  ['王小明 <Ming@example.com>；李四 li@example.com.tw', ['ming@example.com', 'li@example.com.tw'], []],
  ['Wang, Amy <amy@example.com>; Lee, Bob <bob@example>', ['amy@example.com'], ['bob@example']],
  ['"王小明" <ming@example.com>, "李四" <li@example.com>', ['ming@example.com', 'li@example.com'], []],
  ['a@example..com\nb.example.com\n@example.com\nc@@example.com\nd@example.com', ['d@example.com'], ['a@example..com', 'b.example.com', '@example.com', 'c@@example.com']],
  ['a@example.com bob.example.com', ['a@example.com'], ['bob.example.com']],
  ['A@example.com\na@example.com。\nmailto:b@example.com', ['a@example.com', 'b@example.com'], []],
  ['王小明\ta@example.com\n李四\tb@example.com', ['a@example.com', 'b@example.com'], []],
  ['王小明\na@example.com', ['a@example.com'], ['王小明']],
  ['\n , ;\n', [], []],
])('讀出 %j 裡的 email，寫錯的另外列', (text, emails, wrong) => {
  expect(readEmails(text)).toMatchObject({ emails, wrong })
})

test('還在打的最後一個先不說寫錯', () => {
  expect(typedSoFar('a@example.com\nb@exam')).toEqual([])
  expect(typedSoFar('a@example\nb@exam')).toEqual(['a@example'])
  expect(typedSoFar('a@example\n')).toEqual(['a@example'])
  expect(wrongText(['1', '2', '3', '4', '5', '6'])).toBe('「1」「2」「3」「4」「5」等 6 個')
})

test('全形字換成半形，並說換了哪些；還有別的字的算寫錯', () => {
  expect(readEmails('ａ４＠ｅｘａｍｐｌｅ．ｃｏｍ，b@example.com')).toEqual({ emails: ['a4@example.com', 'b@example.com'], wrong: [], fixed: ['a4@example.com'] })
  expect(readEmails('ａ4@example.com').fixed).toEqual(['a4@example.com'])
  expect(readEmails('王@example.com')).toEqual({ emails: [], wrong: ['王@example.com'], fixed: [] })
  expect(readEmails('A4@Example.com').fixed).toEqual([])
})
