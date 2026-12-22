---
title: Go 第三章：用自定义类型和方法写一个能发牌、洗牌和存盘的程序
date: 2026-12-21 20:14:00
description: "从 16 张扑克牌开始，给 deck 定义方法，用切片和多返回值发牌。给手牌追加一张 Joker，看看桌上的黑桃 3 为什么会消失。再用标准库洗牌，把牌序保存到文件，最后用 go test 检查读回来的每一张牌。"
categories:
  - [课外, AI Infra, Go]
tags:
  - 自定义类型
  - 方法与接收者
  - 切片
  - 函数返回值
  - 文件读写
  - 单元测试
series: Go
privacy: protected
sitemap: false
private_section: 课外
---

桌上从左到右放着四张黑桃，依次是 A、2、3、4。把前两张发到手里，桌上就剩下 3 和 4。这时候从别处拿一张 Joker 添到手里，再去翻桌上的第一张牌，翻出来的居然也是 Joker。黑桃 3 去哪儿了？

[上一章](/2026/12/16/Go-Chapter2-Cards/)用一个切片保存手牌。这次把整副牌放进一个切片，再从中切出手牌和余牌。只要弄清楚这三个切片各自能往哪里写，就能找到黑桃 3 消失的原因。

<!-- more -->

## 一、给一副牌起个类型名

上一章每次要看手里的牌，都得写一个 `for` 循环。如果整副牌、发出去的手牌和桌上的余牌都要打印一遍，循环里变的就只有遍历的对象。能不能直接写成 `cards.print()`、`hand.print()` 和 `rest.print()` 呢？

沿用 `code/CardProject` 目录，在 `main.go` 旁边新建 `deck.go`。本章用 Go 1.27.3，命令都在这个子目录里运行。原来的 `card.go` 可以保留，接下来用 `newDeck` 一次生成整副牌。

```go
package main

import "fmt"

type deck []string

func newDeck() deck {
	suits := []string{"Spades", "Diamonds", "Hearts", "Clubs"}
	values := []string{"Ace", "Two", "Three", "Four"}
	cards := deck{}
	for _, suit := range suits {
		for _, value := range values {
			cards = append(cards, value+" of "+suit)
		}
	}
	return cards
}

func (d deck) print() {
	for i, card := range d {
		fmt.Println(i, card)
	}
}
```

*代码 1　deck.go 先生成一副牌，再给这种类型定义打印方法。*

这里特意只取了每种花色的前四张牌。外层循环第一次取到 `"Spades"` 时，内层要把四个点数都走一遍，才轮到下一个花色 `"Diamonds"`。四种花色各有四张，一共就是 16 张。

`type deck []string` 定义了一个新类型 `deck`，它的底层类型是 `[]string`。到了 `cards := deck{}` 这一行，才创建了一个名叫 `cards` 的变量，初始值是一个长度为 0 的 `deck`。原来用来数牌的 `len`、添牌的 `append` 和逐张取牌的 `range` 都还能用。

如果在类型名后面加一个等号，写成 `type deck = []string`，`deck` 就只是 `[]string` 的别名。Go 要求方法的接收者基类型定义在当前包里，给 `[]string` 起个别名并不能让它满足这个条件。

### 括号为什么写在 print 前面

`func (d deck) print()` 比普通函数多了一组括号。前面这组 `(d deck)` 声明了**接收者**（receiver），`d` 是方法里用到的变量名，`deck` 是它的类型。后面的空括号表示调用时不用再传其他参数。把 `main.go` 换成下面几行试试。

```go
package main

func main() {
	cards := newDeck()
	cards[:4].print()
}
```

*代码 2　先取出黑桃这一组，看看花色和点数的顺序。*

```bash
$ go run .
0 Ace of Spades
1 Two of Spades
2 Three of Spades
3 Four of Spades
```

`cards[:4]` 的类型仍然是 `deck`，所以它也有 `print` 方法。调用时，`d` 得到的是这个切片值的一份副本。切片记录的起点、长度和容量都传了过去，存放整副牌的底层数组却没有复制。等到后面在方法里交换两张牌时，调用方也能看到它们换了位置。

这里也可以运行 `go run main.go deck.go`，因为用到的定义都在这两个文件里。如果只写 `go run main.go`，编译器就找不到 `newDeck` 了。

## 二、把一副牌分成手牌和余牌

假设要发 `n` 张牌。只要发出去的牌至少有一张，第一张手牌的下标就是 0，最后一张是 `n-1`，那么第一张余牌的下标刚好就是 `n`。把下面的函数接在 `deck.go` 末尾。

```go
func deal(d deck, n int) (deck, deck) {
	return d[:n], d[n:]
}
```

*代码 3　第一版 deal 用同一个下标把牌分成两段。*

切片表达式 `d[low:high]` 包含下界，不包含上界。省略下界时从 0 开始，省略上界时取到 `len(d)` 为止。所以 `d[:2]` 取下标 0 和 1，`d[2:]` 从下标 2 开始取，两段恰好接上。

函数签名末尾的 `(deck, deck)` 表示这次调用会返回两个值。写成 `hand, rest := deal(cards, 5)`，`hand` 就接到前五张牌，最后一张是方块 A。`rest` 接到余下的 11 张，`rest[0]` 是方块 2。原来的 `cards` 仍然能读到全部 16 张。

这里约定 `0 <= n && n <= len(d)`。发 0 张时手牌为空，全部发完时余牌为空。要是只剩四张还想发五张，程序就会越界，引发 `panic`。即使原切片的容量足够大，能切出 `d[:5]`，`d[5:]` 的下界也超过了默认上界 4。如果张数由玩家输入，调用前就要先检查范围。

### 黑桃 3 是在哪一步消失的

为了看清每个位置，先把 `main.go` 换成只用四张牌的小实验。`deck{...}` 里恰好写了四个牌名，所以这个切片的长度和容量都是 4。

```go
package main

import "fmt"

func main() {
	cards := deck{"A", "2", "3", "4"}
	hand, rest := deal(cards, 2)
	fmt.Println(hand, len(hand), cap(hand))
	fmt.Println(rest)

	hand = append(hand, "Joker")
	fmt.Println(hand)
	fmt.Println(rest)
	fmt.Println(cards)
}
```

*代码 4　只给 hand 追加一张牌，分别查看三个切片。*

```text
[A 2] 2 4
[3 4]
[A 2 Joker]
[Joker 4]
[A 2 Joker 4]
```

发完牌后，`hand` 的长度是 2，容量却有 4。因为 `d[:2]` 只规定了这次取几个元素，往后还能写多远仍取决于原切片的容量。追加一张牌时原数组放得下，`append` 就把 Joker 写到了下标 2。恰巧 `rest` 从这里开始，所以再读 `rest[0]`，黑桃 3 已经被覆盖了。

![手牌和余牌共用一个数组，追加的 Joker 占用了原来存放黑桃 3 的位置](/img/posts/go-deck/deal.svg)

*图 1　上下两行是同一个数组在追加前后的样子。追加以后，hand[2] 和 rest[0] 对应原数组里的同一个位置。*

### 给手牌的容量也划一条界线

发牌时已经知道手牌到哪里结束。如果希望以后给手牌添牌时另找地方存放，可以给切片表达式再加一个下标。用下面的版本替换代码 3，`main.go` 保持不动。

```go
func deal(d deck, n int) (deck, deck) {
	return d[:n:n], d[n:]
}
```

*代码 5　后面的程序和测试都用这一版 deal。*

`d[low:high:max]` 的长度是 `high-low`，容量是 `max-low`。这里省略了 `low`，所以 `d[:2:2]` 的长度和容量都是 2。再运行一次 `go run .`，结果就变了。

```text
[A 2] 2 2
[3 4]
[A 2 Joker]
[3 4]
[A 2 3 4]
```

这次在发牌时仍然没有复制元素。直到追加 Joker 时，`hand` 的容量才不够用，`append` 需要分配新数组。如果在追加之前就执行 `hand[0] = "K"`，改的仍然是原数组，`cards[0]` 也会变成 `"K"`。如果连手里已有的牌也想单独保留一份，可以在发牌后用标准库 `slices` 里的 `hand = slices.Clone(hand)`。

## 三、洗牌时每次该从几张里选

牌是按花色和点数生成的，如果直接发前五张，每次拿到的都是四张黑桃加一张方块 A。发牌之前先把顺序打乱，就要用到交换两个元素的写法。

```go
d[i], d[j] = d[j], d[i]
```

Go 会先算出右边的两个值，再把它们分别赋给左边的两个位置。所以即使先把 `d[j]` 写到 `d[i]`，原来的 `d[i]` 也已经取出来了，不会因此丢掉。

### 每张都随机换一次，结果均匀吗

有个很自然的想法。从第一张走到最后一张，每走到一张，就从整副牌里随机挑一张和它交换，允许自己和自己换。

如果用 `math/rand` 包的 `Intn` 挑下标，要留意 `Intn(n)` 的取值范围是从 0 到 `n-1`。要让 16 个下标都有机会被选中，传进去的数应该是 16。要是写成 `Intn(len(d)-1)`，就永远抽不到最后一个下标。等到只剩一张牌时，还会因为调用 `Intn(0)` 而触发 `panic`。

即使每次都能从整副牌里等概率地挑一个下标，上面的办法仍然有问题。把牌缩减到 A、B、C 三张，第一轮有 3 种选法，第二轮还是 3 种，第三轮也有 3 种。如果每轮独立选择，就有 27 条等可能的交换路径。三张牌一共只有 6 种排列，27 不能被 6 整除，所以这 6 种牌序出现的概率不可能相同。

比如从 ABC 出发，三轮依次选择下标 0、1、2，每一张都和自己交换，最后还是 ABC。如果选择 1、0、2，前两轮正好把 A 和 B 换过去又换回来，最后也得到 ABC。把 27 种选法都列出来，就能数出每一种排列出现了几次。

| 牌序 | 每轮三选一 | 逐轮缩小范围 |
| --- | --- | --- |
| ABC | 4 | 1 |
| ACB | 5 | 1 |
| BAC | 5 | 1 |
| BCA | 5 | 1 |
| CAB | 4 | 1 |
| CBA | 4 | 1 |

*表 1　两列数字分别统计 27 条和 6 条路径。每轮都从三张里选时，得到 ABC 的概率是 4/27，得到 ACB 的概率是 5/27。*

最右边这一列是怎么算出来的呢？先决定最后一个位置放哪张。从三张里任选一张和末尾交换，这个位置就定下来了。接着只从前两张里选一张放到第二个位置，剩下的自然排在第一。这样刚好有 `3 × 2 = 6` 种选法。比如要得到 BCA，第一轮就得选 A 放在末尾，牌序变成 CBA。第二轮只能选 C 放到中间。其余五种牌序也都各自对应唯一的一种选法。

这就是 Fisher–Yates 洗牌法。Go 标准库已经实现了它。在 `deck.go` 的 `import "fmt"` 下面另写一行 `import "math/rand/v2"`，然后把这个方法接在 `deal` 后面。

```go
func (d deck) shuffle() {
	rand.Shuffle(len(d), func(i, j int) {
		d[i], d[j] = d[j], d[i]
	})
}
```

*代码 6　用标准库决定每次交换哪两个位置。*

这里导入的是 `math/rand/v2`，在代码里仍然写 `rand`。如果要单独取随机下标，这个包里的函数叫 [IntN](https://pkg.go.dev/math/rand/v2#IntN)，最后的 N 是大写的。洗牌时可以直接用 `rand.Shuffle`，不用自己取下标或用当前时间设置种子。

`rand.Shuffle` 的第一个参数是元素个数，第二个参数是一个没有名字的函数。每次选好两个下标，`Shuffle` 就拿这两个数调用它。这个函数能直接用外层的 `d`，所以只要写出怎样交换两张牌就行。

调用 `cards.shuffle()` 后，不需要再把返回值赋给 `cards`。虽然接收者拿到的切片值是复制过来的，交换的却是底层数组里的元素。也正因为这样，如果先发牌再洗整副牌，发到手里的牌可能也会变。要让手牌保持原样，可以只调用 `rest.shuffle()`。

## 四、下次打开程序，还能发到同一手牌吗

如果程序每次启动都重新洗牌，就很难重现刚才那一局。既然发牌时只要取前五张，那么保存洗完以后的整副牌，下次按原顺序读回来，就能再次发到同一手牌。

### 从牌名到字节

`os.WriteFile` 接收的文件内容是字节切片 `[]byte`。先拿一个短字符串试试，把下面几行放进代码 4 的 `main` 函数体里，替换原来的发牌实验。

```go
fmt.Println([]byte("Go"))
fmt.Println([]byte("牌"))
fmt.Println([]byte("\xff"))
```

*代码 7　分别查看两个英文字母、一个汉字和一个用转义写出的字节。*

```text
[71 111]
[231 137 140]
[255]
```

源代码里的「牌」用 UTF-8 表示时占三个字节，所以第二行打印了三个数。第三行的 `"\xff"` 里只有一个值为 255 的字节，单独拿出来并不是合法的 UTF-8 文本。转换成 `[]byte` 后它仍然是 255，因为这个转换取出的是字符串里原有的字节，不会替程序检查或重新编码文本。

现在还差一步。`deck` 里有好多个字符串，存盘时怎样知道一个牌名在哪里结束，下一个牌名又从哪里开始？这里生成的牌名都不为空，也不含逗号，所以可以用英文逗号隔开。比如 `strings.Join(deck{"A", "2", "3"}, ",")` 得到 `"A,2,3"`，读回来再用 `strings.Split` 按逗号切开。

### 写文件和读文件都可能失败

接下来要用到 `os` 和 `strings` 两个包。在 `deck.go` 里，把 `package main` 后的两行 `import` 替换成下面这组导入。

```go
import (
	"fmt"
	"math/rand/v2"
	"os"
	"strings"
)
```

在文件末尾加上保存和读取的代码。

```go
func (d deck) saveToFile(filename string) error {
	text := strings.Join(d, ",")
	return os.WriteFile(filename, []byte(text), 0o600)
}

func newDeckFromFile(filename string) (deck, error) {
	data, err := os.ReadFile(filename)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return deck{}, nil
	}
	return deck(strings.Split(string(data), ",")), nil
}
```

*代码 8　保存时返回一个错误值，读取时把牌和错误值一起返回。*

`strings.Join` 的第一个参数要求是 `[]string`，为什么可以直接把 `d` 传进去？因为 `deck` 和 `[]string` 的底层类型相同，其中 `[]string` 又是未命名类型，满足 Go 的赋值规则。显式写成 `[]string(d)` 也可以。读回来时用 `deck(...)` 把结果写成项目里的类型，后面又能调用 `print` 和 `shuffle` 了。

在这里，`0o600` 是八进制数。在 Linux 上新建文件时，它表示只给文件所有者读写权限，实际权限还受 `umask` 影响。如果同名文件已经存在，`os.WriteFile` 会先清空原内容再写入，保留原来的权限。因此运行示例前要留意文件名，别把上一次想保留的牌局盖掉。

读文件时有两种情况很容易混淆。如果路径不存在，`os.ReadFile` 会返回错误。此时 `return nil, err` 里的第一个值是切片的零值，第二个值说明读取失败的原因。调用方要先检查第二个值，只有 `err == nil` 才表示没有出错。

如果文件存在却是空的，读取就能成功，这里约定它表示一副空牌。之所以单独判断，是因为 `strings.Split("", ",")` 的结果是 `[]string{""}`，长度为 1，直接拿来用就会凭空多出一张没有名字的牌。

如果以后允许玩家自己起牌名，`"A,B"` 也可能是一张牌，这时候靠逗号就分不清了。这个简单格式只用来读写本程序生成的牌名。

### 保存刚洗好的牌，再从文件里发五张

现在 `deck.go` 里保留代码 1 的类型和函数、代码 5 的 `deal`、代码 6 的 `shuffle` 和代码 8 的读写函数。把 `main.go` 换成最后这个版本。

```go
package main

import (
	"fmt"
	"log"
)

func main() {
	cards := newDeck()
	cards.shuffle()
	if err := cards.saveToFile("round.txt"); err != nil {
		log.Fatal(err)
	}

	loaded, err := newDeckFromFile("round.txt")
	if err != nil {
		log.Fatal(err)
	}
	if len(loaded) < 5 {
		log.Fatal("不足五张牌，无法发牌")
	}
	hand, rest := deal(loaded, 5)
	hand.print()
	fmt.Println("还剩", len(rest), "张牌")
}
```

*代码 9　每次运行 go run . 都会重新洗牌，并在当前目录写入 round.txt。*

`if err := ...; err != nil` 会先执行保存操作，再检查返回值。写入失败时，`main` 里的 `log.Fatal(err)` 会打印错误并调用 `os.Exit(1)` 结束程序，避免接着读出旧牌或只写了一半的文件。读写函数只负责把错误交给调用方，因此测试里遇到相同的错误时，可以只让当前这项测试失败，其他测试照常运行。

要重现同一手牌，可以在第一次运行之后，暂时删掉 `main` 里从 `cards := newDeck()` 开始到保存结束的几行，让程序直接从 `loaded, err := ...` 开始读。再运行一次，前五张牌的顺序就和上次一样，最后一行仍然是 `还剩 11 张牌`。

## 五、让 go test 检查牌是不是发对了

桌上本来是黑桃 3 和 4，后来变成了 Joker 和 4。如果只数张数，两次都是 2，根本看不出问题。要把开头的实验写成测试，最值得检查的就是给手牌添了一张以后，桌上留下的还是不是原来那两张。

在同一个目录下新建 `deck_test.go`，先写两个测试。

```go
package main

import (
	"slices"
	"testing"
)

func TestNewDeck(t *testing.T) {
	cards := newDeck()
	if len(cards) != 16 {
		t.Fatalf("生成了 %d 张牌，期望 16 张", len(cards))
	}
	if cards[0] != "Ace of Spades" || cards[15] != "Four of Clubs" {
		t.Errorf("首尾两张牌是 %q 和 %q", cards[0], cards[15])
	}
}

func TestDeal(t *testing.T) {
	cards := deck{"A", "2", "3", "4"}
	hand, rest := deal(cards, 2)
	hand = append(hand, "Joker")
	if !slices.Equal(hand, deck{"A", "2", "Joker"}) {
		t.Errorf("追加后的手牌是 %v", hand)
	}
	if !slices.Equal(rest, deck{"3", "4"}) {
		t.Errorf("余牌变成了 %v，期望 [3 4]", rest)
	}
}
```

*代码 10　第一项测试检查新牌的张数和首尾，第二项测试重现开头的发牌过程。*

`go run .` 会略过文件名以 `_test.go` 结尾的测试文件。运行 `go test` 时，Go 会把这些文件也编译进来，查找形如 `func TestXxx(t *testing.T)` 的测试函数。这里 `T` 是标准库 `testing` 里定义的结构体类型，`t` 是指向它的指针。每个测试都可以通过自己的 `t` 记录日志、报告失败。

为什么第一处用 `Fatalf`，后面却改用 `Errorf`？假如只生成了 12 张牌，测试还去取 `cards[15]`，程序就会越界。因此张数不对时要让当前测试停下来。检查手牌时，即使手牌有误，也可以继续检查余牌，这时用 `Errorf` 就够了。

| 方法 | 调用后会发生什么 |
| --- | --- |
| `t.Fail()` | 标记失败，继续执行 |
| `t.Error(...)` | 记录错误并标记失败，继续执行 |
| `t.Fatal(...)` | 记录错误并标记失败，停止当前测试 |
| `t.Log(...)` | 记录日志，测试失败或加了 `-v` 时可以看到 |
| `t.Name()` | 返回当前测试的名称 |

*表 2　Errorf、Fatalf 和 Logf 还能像 fmt.Printf 一样，用 %d、%v 等占位符把值填进消息里。*

可以暂时把 `deal` 换回代码 3，单独运行 `go test -run '^TestDeal$'`。这时 `TestDeal` 会报告 `余牌变成了 [Joker 4]，期望 [3 4]`。换回代码 5，再运行相同的命令，这项测试就通过了。

### 存盘前后要比顺序，洗牌前后呢

假设保存的是方块 2、黑桃 A，读出来却是黑桃 A、方块 2。牌一张也没少，但下次发出去的第一张就不对了。`slices.Equal` 会先比较长度，再逐个比较相同位置上的元素，正好适合检查存盘前后的牌序。

在 `deck_test.go` 的导入列表里加上 `"path/filepath"`，然后接着写下面两个测试。

```go
func TestSaveAndLoad(t *testing.T) {
	path := filepath.Join(t.TempDir(), "round.txt")
	cases := []deck{
		newDeck(),
		{"Two of Diamonds", "Ace of Spades"},
		{},
	}
	for _, want := range cases {
		if err := want.saveToFile(path); err != nil {
			t.Fatal(err)
		}
		got, err := newDeckFromFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, want) {
			t.Errorf("读到 %q，期望 %q", got, want)
		}
	}
}

func TestShuffle(t *testing.T) {
	for _, cards := range []deck{newDeck(), {"Ace"}, {}} {
		before := slices.Clone(cards)
		cards.shuffle()
		slices.Sort(before)
		slices.Sort(cards)
		if !slices.Equal(cards, before) {
			t.Errorf("洗牌前后牌的种类或数量变了，得到 %q", cards)
		}
	}
}
```

*代码 11　存盘测试依次写入整副牌、两张牌和空牌，洗牌测试也把只剩一张和一张都没有的情况算了进去。*

`[]deck` 是一个切片，每个元素又是一副牌。里面的 `{"Ace"}` 就是省略了类型名的 `deck{"Ace"}`。`t.TempDir()` 给这次测试准备了一个临时目录，测试结束后会自动清理。三次保存都用临时目录下的同一个文件，正好还能检查把长内容换成短内容后，文件里有没有留下上次的牌名。

即使洗牌程序完全正确，洗完的牌序也有可能恰好和原来一样。因此，不能把「牌序一定要变」当成测试通过的条件。真正需要保留下来的是每一种牌以及它出现的次数。先用 `slices.Clone` 留一份副本，洗完再把两份牌分别排好序，就能逐张比较了。如果只写 `before := cards`，两边会共用底层数组，洗牌时哪怕把一张牌写丢了，拿来对照的那一份也会跟着变。

在 `CardProject` 目录下运行 `go test -v`，就能逐项看到 `TestNewDeck`、`TestDeal`、`TestSaveAndLoad` 和 `TestShuffle` 的结果。最后一项能检查洗牌有没有丢牌或多出牌，却无法判断各种排列出现的概率是否相同。第三节里每轮都从整副牌中选的办法，同样能通过这项测试。

再回头看那张黑桃 3。如果还想把桌上的两张牌洗一洗，直接调用 `rest.shuffle()` 就行。黑桃 3 和 4 可能会交换位置，但手里的 A 和 2 不会动。等到再往手里添一张 Joker，因为发牌时已经用 `d[:2:2]` 限制了容量，这一次桌上的两张牌也都能留下来。

进一步阅读可以参考 Go 语言规范里的[方法声明](https://go.dev/ref/spec#Method_declarations)和[切片表达式](https://go.dev/ref/spec#Slice_expressions)、标准库的 [Shuffle 实现](https://go.dev/src/math/rand/v2/rand.go)、[文件读写](https://pkg.go.dev/os#WriteFile)和 [testing 包文档](https://pkg.go.dev/testing)。

[下一章](/2026/12/22/Go-Chapter4-Structs/)给联系人写一个改名的方法。同样用值接收者，`shuffle` 能打乱一副牌，`updateName` 却没能改掉联系人的名字。把手牌和得分一起放进结构体里，还能看到这两种情况同时发生。
