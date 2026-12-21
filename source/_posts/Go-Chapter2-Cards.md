---
title: Go 第二章：从一张扑克牌到一手牌，学习变量、函数和切片
date: 2026-12-16 14:50:00
description: "用 Go 写一个扑克牌小程序。从保存牌名的字符串开始，比较 var、:= 和 = 的用法，把返回牌名的函数移到另一个文件，再用切片存放手牌。通过一次发牌和一次改牌，观察 append 返回了什么，以及为什么给 range 里的变量赋值，手里的牌却没变。"
categories:
  - [课外, AI Infra, Go]
tags:
  - 变量声明
  - 作用域
  - 函数返回值
  - 数组
  - 切片
  - range
series: Go
privacy: protected
sitemap: false
private_section: 课外
---

上一章的 Hello World 程序只打印了一行字。如果把这行字换成 `"Ace of Spades"`，屏幕上就会出现一张黑桃 A 的牌名。可要是接着又发了一张方块 5，该把它放在哪儿呢？如果直接把原来的牌名改成 `"Five of Diamonds"`，手里就只剩方块 5 了。

这就要看程序想记录什么了。如果只关心刚发出来的那张牌，每发一次牌，换掉原来的值就行。如果要知道手里一共有哪几张牌，每次发牌时就得把新牌添到原来的手牌里。这一章从这两种写法入手，最后给每张牌编上号，按顺序打印出来。

<!-- more -->

## 一、用一个变量记住牌名

沿用上一章的目录，在有 `go.mod` 的 `code` 目录下新建一个子目录 `CardProject`，把下面的程序保存为 `CardProject/main.go`。本章的命令都在这个子目录里运行，使用的 Go 版本是 1.27.3。

```go
package main

import "fmt"

func main() {
	var card string = "Ace of Spades"
	fmt.Println(card)

	card = "Five of Diamonds"
	fmt.Println(card)
}
```

*代码 1：先后打印两次 card 的值。*

```bash
$ go run .
Ace of Spades
Five of Diamonds
```

`var card string = "Ace of Spades"` 声明了一个名叫 `card` 的变量。Go 把类型写在变量名后面，所以这里的 `string` 说明 `card` 用来存放字符串，等号右边的 `"Ace of Spades"` 是它的初始值。

第二次打印时为什么只剩下了方块 5？因为 `card = "Five of Diamonds"` 给同一个变量重新赋了值。第一行输出还留在终端上，但再去读 `card`，读到的已经是新的牌名了。

### 声明时还不知道值怎么办

比如要记录一副牌有多少张，可以先声明一个整数变量 `deckSize`，等确定这副牌不含大小王以后，再把张数设为 52。把 `main` 的函数体换成下面几行就可以看到中间的变化。

```go
var deckSize int
fmt.Println(deckSize)
deckSize = 52
fmt.Println(deckSize)
```

*代码 2：第一次打印 0，第二次打印 52。*

即使声明时没有写初始值，变量也已经有了一个值，叫作这个类型的**零值**（zero value）。`int` 和 `float64` 的零值都是数值 0，`bool` 的零值是 `false`，而 `string` 的零值是空字符串 `""`。如果用 `fmt.Println` 打印空字符串，看到的就只有一个空行。

### 什么时候可以省略类型

如果一开始就知道张数，下面几种声明方式任选一种即可。

| 写法 | 声明时提供了哪些信息 |
| --- | --- |
| `var deckSize int` | 只指定类型，初始值为 0 |
| `var deckSize int = 52` | 同时指定类型和初始值 |
| `var deckSize = 52` | 根据初始值推断出类型为 int |
| `deckSize := 52` | 在函数里使用短变量声明，类型也是 int |

*表 1：四种写法都声明了一个 int 变量，只有第一种的初始值是 0。*

同样，代码 1 的第一行声明也可以简写成 `card := "Ace of Spades"`。虽然省掉了 `string`，编译器仍然知道 `card` 是字符串，所以接下来可以给它赋另一个牌名，却不能写 `card = 52`。

## 二、为什么有时候能用 :=，有时候只能用 =

如果把代码 1 中两次给 `card` 赋值的地方都换成 `:=`，程序就无法通过编译，编译器给出的原因是 `no new variables on left side of :=`。这里的关键词是 new。第一次用了 `:=`，当前代码块里就已经有了 `card`，第二次左边又只有它一个名字，没有新变量可以声明。

不过，如果左边有好几个名字，情况就有些不同了。

```go
card := "Ace of Spades"
card, count := "Five of Diamonds", 2
fmt.Println(card, count)
```

*代码 3：输出 Five of Diamonds 2。第二行沿用了 card，同时声明了 count。*

同一个代码块里，只要左边至少有一个新的非空白标识符，已经在这个块里声明过的变量就可以一起出现在 `:=` 左边，前提是它们的类型保持不变。这里的「非空白」指的是 `_` 不能算作新名字。

为什么要强调「同一个代码块」呢？先看一个函数外和函数内各有一个变量的例子。

```go
package main

import "fmt"

var deckSize = 52

func main() {
	cardCount := 2
	fmt.Println(deckSize, cardCount)
	printSize()
}

func printSize() {
	fmt.Println(deckSize)
}
```

*代码 4：运行后第一行是 52 2，第二行是 52。*

`deckSize` 声明在函数外，是包级变量，两个函数都可以访问它。包级变量可以用 `var` 声明，却不能写成 `deckSize := 52`。`cardCount` 声明在 `main` 的函数体里，到了 `printSize` 里就找不到这个名字了。如果把第二个函数里的打印语句改成 `fmt.Println(cardCount)`，编译器就会报 `undefined: cardCount`。

一个名字在源代码中可以使用的范围叫作**作用域**（scope）。即使还在同一个函数里，遇到一对新的大括号，也可能进入一个更小的作用域。比如把下面几行放进 `main` 里。

```go
card := "Ace of Spades"
{
	card := "Five of Diamonds"
	fmt.Println(card)
}
fmt.Println(card)
```

*代码 5：先打印 Five of Diamonds，再打印 Ace of Spades。*

内层的 `:=` 声明了另一个同名变量，暂时遮住了外层的 `card`。出了大括号，外层的名字又可以用了。如果把内层的 `:=` 改成 `=`，这时就会直接修改外层的变量，两次打印的结果都是方块 5。后面用循环逐张取牌时，还会碰到这个区别。

## 三、让函数返回一张牌

如果牌名由另一个函数提供，调用它的地方还需要知道这张牌是怎么产生的吗？先写一个最简单的 `newCard`，让它每次都返回方块 5。把 `main.go` 换成下面的内容。

```go
package main

import "fmt"

func main() {
	card := "Ace of Spades"
	fmt.Println(card)
	card = newCard()
	fmt.Println(card)
}

func newCard() string {
	return "Five of Diamonds"
}
```

*代码 6：运行结果和代码 1 相同，这一次第二个牌名来自函数的返回值。*

`newCard` 后面的空括号表示调用时不需要传参数。括号后面的 `string` 说明调用这个函数会得到一个字符串。执行到 `card = newCard()` 时，程序先调用 `newCard`，等它用 `return` 把牌名交回来，再把这个字符串赋给 `card`。

这里正好可以回答课程里的第一道题。既然变量声明可以省略类型，函数能不能也省掉 `string`，让编译器根据 `return` 后面的内容推断？

Go 要求在函数签名里写明返回值的类型。去掉 `string` 以后，`func newCard()` 声明的就是一个没有返回值的函数。如果函数体里还写着 `return "Five of Diamonds"`，编译器就会提示 `too many return values`。至于 `newCard` 写在 `main` 前面还是后面，都不影响调用。

### 把函数移到另一个文件

课程里的第二道题把 `printState` 放进了 `state.go`，再从 `main.go` 里调用它。用刚才的程序也可以做同一个实验。把代码 6 末尾的 `newCard` 从 `main.go` 里剪下来，放到同一目录下的 `card.go` 中，并在文件开头写上包声明。

```go
package main

func newCard() string {
	return "Five of Diamonds"
}
```

*代码 7：card.go 的全部内容。这个文件里没有用到 fmt，所以不需要导入它。*

```bash
$ go run main.go
# command-line-arguments
./main.go:8:9: undefined: newCard
$ go run main.go card.go
Ace of Spades
Five of Diamonds
$ go run .
Ace of Spades
Five of Diamonds
```

*代码 8：只列出 main.go 时，编译器看不到 card.go 里的函数。*

第一条命令只编译指定的文件。后两条命令都把这两个文件编进了同一个包，所以 `main` 能直接调用 `newCard`。同理，原题里的 `go run main.go state.go` 也能运行，输出是 `California`。

`newCard` 和 `printState` 的首字母都是小写的，说明它们没有导出。同一个包里的其他文件照样可以调用它们。如果以后要把发牌的功能单独做成一个供其他包导入的包，就要把函数名改成 `NewCard`，调用方再导入那个包。单把另一个目录的包名也写成 `main`，两个目录里的文件仍然分属不同的包。

## 四、用切片把手里的牌留下来

到现在为止，程序每次都用方块 5 替换了黑桃 A。要想同时保留这两张牌，可以把它们按顺序放进一个数组（array）里。保留 card.go，接下来的代码 9 到代码 11 分别替换 main 的函数体。

```go
cards := [2]string{"Ace of Diamonds", newCard()}
fmt.Println(cards[0])
fmt.Println(cards[1])
```

*代码 9：这次第一张牌换成了方块 A，第二张仍然由 newCard 返回。*

`[2]string` 中的 2 是数组长度，`string` 是元素类型。下标从 0 开始，所以第一张牌在 `cards[0]`，最后一张在 `cards[1]`。数组的长度是类型的一部分，`[2]string` 和 `[3]string` 是两种不同的类型。如果还要发第三张牌，原来的数组里就没有位置了。

把方括号里的 2 去掉，写成 `[]string`，声明出来的就是**切片**（slice）。运行下面这段代码时，留意追加前后的两次输出。

```go
cards := []string{"Ace of Diamonds", newCard()}
more := append(cards, "Six of Spades")
fmt.Println(len(cards), cards)
fmt.Println(len(more), more)
```

*代码 10：把 append 的返回值交给另一个变量，方便对照。*

```text
2 [Ace of Diamonds Five of Diamonds]
3 [Ace of Diamonds Five of Diamonds Six of Spades]
```

为什么明明追加了一张牌，`len(cards)` 却还是 2？要弄清楚这一点，得先看看切片和存放牌名的数组之间有什么关系。

切片记录了从底层数组的什么位置开始取元素、当前能取到几个元素，以及从起点到可用空间末尾一共能放几个元素。后两个数分别叫作长度（length）和容量（capacity），可以用 `len` 和 `cap` 读出来。

![追加黑桃 6 前后，原切片 cards 的长度仍为 2，返回的新切片 more 长度为 3](/img/posts/go-cards/append.svg)

*图 1：代码 10 中原切片的容量只有 2，第三张牌放不下，append 需要另找一个更大的数组。图中只画出了有牌的位置。*

`append` 会把原有元素复制到新数组里，再放入黑桃 6，最后返回一个指向新数组的切片。`cards` 仍然描述原来的两张牌。程序如果只需要保留最新的手牌，就可以把返回值赋给原来的变量，写成 `cards = append(cards, "Six of Spades")`。

### 容量够用时，还会复制吗

假设桌面上刚好有三个位置，前两个放着方块 A 和方块 5。先把前两个位置取出来作为手牌，再发一张牌，看看桌面上的第三个位置发生了什么变化。

```go
table := [3]string{"Ace of Diamonds", newCard()}
cards := table[:2]
more := append(cards, "Six of Spades")

fmt.Println(len(cards), cap(cards))
fmt.Println(len(more), cap(more))
fmt.Println(table[2])
```

*代码 11：从一个长度为 3 的数组里取出前两个元素。*

```text
2 3
3 3
Six of Spades
```

`table[:2]` 从下标 0 开始取，一直取到下标 2 之前，所以长度是 2。从起点算起，底层数组里一共有三个位置，容量就是 3。这一次 `append` 可以沿用原来的数组，于是直接读 `table[2]` 也能看到黑桃 6。

不过，即使第三张牌已经写进了数组，直接读 `cards[2]` 仍然会越界，因为下标是否有效取决于长度。要读第三张牌，可以用 `more[2]`。如果又把最后一张牌打了出去，写一句 `more = more[:2]` 就能让手牌重新只剩前两张，数组里的第三个位置并不会因此清空。

## 五、用 for 和 range 逐张取牌

手里的牌越来越多，如果每次发牌以后都要跟着补一句 `fmt.Println(cards[...])`，很快就会遇到一个问题。写程序的时候，怎么知道运行时手里会有几张牌呢？

`range` 可以按照下标从小到大的顺序遍历切片。保留代码 7 的 `card.go`，把 `main.go` 改成下面这样，就可以运行完整的手牌程序了。

```go
package main

import "fmt"

func main() {
	cards := []string{"Ace of Diamonds", newCard()}
	cards = append(cards, "Six of Spades")

	for i, card := range cards {
		fmt.Println(i, card)
	}
}
```

*代码 12：在 CardProject 目录里运行 go run .，每张牌占一行。*

```text
0 Ace of Diamonds
1 Five of Diamonds
2 Six of Spades
```

第一次进入循环时，`i` 是 0，`card` 是 `cards[0]` 的值。下一次 `i` 变成 1，取到的就是方块 5。取完黑桃 6，循环也就结束了。如果希望给看牌的人从 1 开始编号，把打印语句改成 `fmt.Println(i+1, card)` 就行，切片的下标仍然从 0 开始。

如果只想看牌名，可以写 `for _, card := range cards`，用空白标识符 `_` 丢掉下标。反过来，如果只写 `for i := range cards`，拿到的就是下标。这个区别在换牌时很有用。

### 给 card 赋了新值，为什么牌没换掉

假设想把方块 5 换成红桃 K。把下面的代码接在代码 12 的循环后面，先看循环里打印的牌，再看循环结束后手里的第二张牌。

```go
for i, card := range cards {
	if i == 1 {
		card = "King of Hearts"
		fmt.Println(card)
	}
}
fmt.Println(cards[1])
```

*代码 13：循环里打印 King of Hearts，循环外打印的却是 Five of Diamonds。*

当 `i` 等于 1 时，可以把这一次取牌理解成执行了一次 `card := cards[1]`。现在有两个地方保存着方块 5 的牌名。把新的字符串赋给循环变量 `card`，切片里下标为 1 的那个元素当然还保留着原来的值。

既然已经知道要换的是第二张牌，直接写 `cards[1] = "King of Hearts"` 就够了。如果只知道要换掉方块 5，却不知道它排在第几张，就可以让循环去找。

```go
for i, card := range cards {
	if card == "Five of Diamonds" {
		cards[i] = "King of Hearts"
		break
	}
}
fmt.Println(cards)
```

*代码 14：找到第一张方块 5 后，修改对应的切片元素，再用 break 退出循环。*

```text
[Ace of Diamonds King of Hearts Six of Spades]
```

回到开头发牌的问题。如果只关心刚发的牌，`card = newCard()` 就能记住它。如果要把这张牌留在手里，就用 `cards = append(cards, newCard())`。而换牌时，手里的牌既没有增加，也没有减少，找到它原来的位置，给 `cards[i]` 赋个新值就行了。

进一步阅读可以参考 [Go 语言规范中的短变量声明](https://go.dev/ref/spec#Short_variable_declarations)、[切片的追加与复制](https://go.dev/ref/spec#Appending_and_copying_slices)和 [range 子句](https://go.dev/ref/spec#For_range)。

[下一章](/2026/12/21/Go-Chapter3-Deck/)把一副牌切成两段，前一段发到手里，后一段留在桌上。这时如果往手里再添一张牌，桌上的第一张牌也可能跟着变。用刚才的长度和容量就能解释这是怎么回事。
