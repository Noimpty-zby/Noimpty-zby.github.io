---
title: Go 第四章：结构体与指针，为什么改完名字还是 Alex？
date: 2026-12-22 21:17:00
description: "给联系人 Alex 改名，方法里打印的是 Jim，回到 main 却还是 Alex。从嵌套结构体和指针接收者入手，比较两个指针变量的地址，再给上一章的牌局留一份副本，看看哪些数据会跟着变。"
categories:
  - [课外, AI Infra, Go]
tags:
  - 结构体
  - 指针
  - 方法与接收者
  - 值传递
  - 数组
  - 切片
series: Go
privacy: protected
sitemap: false
private_section: 课外
---

通讯录里有一位叫 Alex Anderson 的联系人。调用 `alex.updateName("Jim")` 以后，在方法里打印名字，得到的是 Jim。紧接着回到 `main` 再打印一次，名字却还是 Alex。

[上一章](/2026/12/21/Go-Chapter3-Deck/)的 `cards.shuffle()` 也没有返回值，洗完以后牌的顺序却能变。两个方法都给接收者里的数据赋了新值，为什么一个改得动，一个改不动？

<!-- more -->

## 一、把姓名和联系方式放在一起

沿用第一章的 `code` 目录，在 `go.mod` 旁边新建一个 `STRUCT` 子目录，把下面的程序保存为 `STRUCT/main.go`。本章用 Go 1.27.3，进入 `STRUCT` 目录运行 `go run .` 就能看到结果。

```go
package main

import "fmt"

type contactInfo struct {
	email   string
	zipCode string
}

type Person struct {
	firstName string
	lastName  string
	contact   contactInfo
}

func (p Person) updateName(newFirstName string) {
	p.firstName = newFirstName
	fmt.Println("方法里", p.firstName)
}

func main() {
	alex := Person{
		firstName: "Alex",
		lastName:  "Anderson",
		contact: contactInfo{
			email:   "alex@example.com",
			zipCode: "02108",
		},
	}

	fmt.Printf("%+v\n", alex.contact)
	alex.updateName("Jim")
	fmt.Println("返回后", alex.firstName)
}
```

*代码 1　先让 updateName 和上一章的 shuffle 一样，使用值接收者。*

```text
{email:alex@example.com zipCode:02108}
方法里 Jim
返回后 Alex
```

和 C、C++ 里的 `struct` 一样，Go 的结构体可以把不同类型的数据放在一起。`type Person struct { ... }` 定义了一个类型，每个 `Person` 都有三个**字段**。前两个字段保存名和姓，第三个字段 `contact` 本身又是一个结构体，类型叫 `contactInfo`。

要读邮箱，先用 `alex.contact` 取到联系方式，再用 `.email` 取出里面的字符串，连起来就是 `alex.contact.email`。这里给内层结构体起了字段名 `contact`，因此不能跳过这一级写成 `alex.email`。

如果想一次看清联系方式里的所有字段，可以像代码 1 那样用 `%+v`。对这里的结构体，`%v` 只列出字段值，`%+v` 还会带上字段名。邮编用字符串保存，这样 `"02108"` 开头的 0 也能保留下来。

`Person` 的首字母大写，字段名却都是小写。Go 分别判断类型和字段是否导出。如果把这两个类型移到一个单独的通讯录包，其他包导入它以后，可以使用 `Person` 类型，却不能直接读写它的 `firstName` 字段。

### 创建一个联系人有几种写法

代码 1 里，`Person{...}` 这段表达式叫作**结构体字面量**。写出字段名以后，字段可以换个顺序，暂时还不知道的联系方式也可以先不填。把 `main` 的函数体换成下面几行，比较三种写法。这里用 `%q` 给字符串加上引号，空字符串也能看得清。

```go
a := Person{lastName: "Anderson", firstName: "Alex"}
b := Person{"Alex", "Anderson", contactInfo{}}

var c Person
c.firstName = "Alex"
c.lastName = "Anderson"

fmt.Println(a == b, b == c)
fmt.Printf("%q %q\n", c.contact.email, c.contact.zipCode)
```

*代码 2　三种写法得到的姓名相同，联系方式里的两个字符串也相同。*

```text
true true
"" ""
```

`a` 省略了 `contact`，Go 就用这个字段所属类型的零值来填。`contactInfo` 里有两个字符串，所以它的零值就是两个字段都为空字符串的结构体。

`b` 省略了字段名，三个值就得按声明顺序写全。如果把名和姓写反，两个位置需要的都是 `string`，编译器也看不出问题。写成 `Person{"Alex", "Anderson"}` 则会少一个字段。一个字面量里也不能只给其中几个值标上字段名。

`var c Person` 先声明变量 `c`，所有字段都取零值，随后才逐个给字段赋值。此时 `c.contact` 已经有值，可以直接写 `c.contact.email = "alex@example.com"`。

这里能用 `==` 比较两个 `Person`，是因为所有字段都可以比较。如果以后加上一个切片字段，整个结构体就不能再用 `==` 比较了。

### 为什么内层的右花括号后面也有逗号

回到代码 1。`zipCode: "02108",` 末尾的逗号属于内层字面量。到了下一行，`contactInfo{...}` 整体又是外层 `contact` 的值，所以内层的 `}` 后面还有一个逗号。

如果删掉这两个逗号中的任意一个，相应的行就会以字符串字面量或 `}` 结尾。按照 Go [自动插入分号的规则](https://go.dev/ref/spec#Semicolons)，换行处会多出一个分号，编译器在这里却还等着逗号或右花括号。因此，当最后一个值和右花括号分行写时，最后一个值后面也要加逗号。代码 2 把右花括号写在同一行，就可以省掉末尾的逗号。

## 二、让 updateName 改到原来的联系人

Go 的函数参数都按值传递。调用函数时，实参的值会赋给对应的形参，方法的接收者也遵循这条规则。

把 `main` 恢复成代码 1。调用 `alex.updateName("Jim")` 时，接收者 `p` 是个新的局部变量。因为它的类型是 `Person`，所以这次调用相当于先做了一次 `p := alex`。接下来给 `p.firstName` 赋值，改到的自然是 `p` 里面的名字。就算把 `p.contact.email` 也改了，`alex.contact.email` 还是原来的邮箱。

如果想保留原来的联系人，可以让方法返回改好名字的 `Person` 值，由调用方决定是否用它替换 `alex`。这里希望方法直接改动 `alex`，所以把原来的 `updateName` 换成下面这个版本，`main` 里的调用保持原样。

```go
func (p *Person) updateName(newFirstName string) {
	p.firstName = newFirstName
	fmt.Println("方法里", p.firstName)
}
```

*代码 3　把接收者的类型改成指向 Person 的指针，赋值语句保持不变。*

```text
{email:alex@example.com zipCode:02108}
方法里 Jim
返回后 Jim
```

这次传给接收者的是 `&alex`。`&` 是取地址运算符，`&alex` 得到一个指向变量 `alex` 的指针。声明里的 `*Person` 表示这种指针的类型。如果把星号写在表达式 `*p` 里，它就表示**解引用**，通过指针访问它指向的那个变量。

现在可以把这一行赋值展开成 `(*p).firstName = newFirstName`。因为 `p` 指向 `alex`，所以写进去的就是 `alex.firstName`。对指向结构体的指针，Go 允许把 `(*p).firstName` 简写成 `p.firstName`。如果只声明了 `var p *Person`，它的零值是 `nil`，还没有指向任何联系人，这时写入 `p.firstName` 就会触发 `panic`。

### 为什么调用时没写 &alex

`updateName` 的接收者是 `*Person`，而 `alex` 的类型是 `Person`。因为变量 `alex` 可以取地址（也叫**可寻址**），所以 Go 允许把 `(&alex).updateName("Jim")` 写成 `alex.updateName("Jim")`。

这里省掉的取地址操作发生在[调用方法](https://go.dev/ref/spec#Calls)时，和方法里访问字段时省掉的解引用是两回事。如果换成普通函数 `func rename(p *Person, s string)`，调用时仍然要写 `rename(&alex, "Jim")`。

用两种方式存放联系人，就能看出这个条件的作用。切片 `[]Person` 用整数下标查找联系人，`map[string]Person` 则用字符串作键，保存 `Person` 值。下面用键 `"a"` 查找 Alex。把 `main` 的函数体换成下面的代码，保留代码 3 的指针接收者。

```go
people := []Person{{firstName: "Alex"}}
people[0].updateName("Jim")
fmt.Println(people[0].firstName)

book := map[string]Person{"a": {firstName: "Alex"}}
// book["a"].updateName("Jim")
person := book["a"]
person.updateName("Jim")
fmt.Println(book["a"].firstName)
book["a"] = person
fmt.Println(book["a"].firstName)
```

*代码 4　两处字面量中都能从外层类型推断出元素类型，所以内层的 `{firstName: "Alex"}` 省略了前面的 Person。*

```text
方法里 Jim
Jim
方法里 Jim
Alex
Jim
```

切片元素 `people[0]` 可以取地址，所以第一处调用能直接改到切片里的联系人。`book["a"]` 虽然也能放在赋值号左边，Go 却不允许取它的地址。如果去掉注释，编译器就无法替这次调用补上 `&`。

这里已知键 `"a"` 存在。把对应的联系人取出来赋给 `person`，就有了一个可以取地址的变量。方法先改了 `person`，这时再查一次 `book["a"]`，得到的仍然是 Alex。直到把改好的值写回 map，查出来的名字才变成 Jim。

## 三、把指针传给函数，两个地址相同吗

既然方法可以通过指针改动外面的变量，那么指针本身也会被复制吗？把 `main.go` 换成下面这道题。两处 `Println` 里的表达式完全一样，输出会一样吗？

```go
package main

import "fmt"

func main() {
	name := "bill"
	namePointer := &name

	fmt.Println(&namePointer)
	printPointer(namePointer)
}

func printPointer(namePointer *string) {
	fmt.Println(&namePointer)
}
```

*代码 5　调用时传入 namePointer，打印时却又在前面加了一个 &。*

两行输出的地址**不同**。`main` 里的 `namePointer` 是一个局部变量，`printPointer` 里的同名形参是另一个变量。调用函数时，Go 把前者保存的指针值复制给后者。这两个变量都指向 `name`，但各有自己的地址。

![main 中的指针变量位于 B，形参位于 C，两者都保存地址 A，指向值为 bill 的变量 name](/img/posts/go-structs/pointers.svg)

*图 1　用 A、B、C 代替一次运行中的实际地址。程序先打印 B，再打印 C。如果去掉两个 Println 里的取地址符，打印的就都是 A。*

| 表达式 | 类型 | 图中的值 |
| --- | --- | --- |
| `*namePointer` | `string` | 两处都是 `"bill"` |
| `namePointer` | `*string` | 两处都是 A |
| `&namePointer` | `**string` | 在 `main` 里是 B，在函数里是 C |

*表 1　从中间一行出发，解引用一次可以读到名字，取地址一次可以得到指针变量自己的地址。*

### 直接比较两个指针

实际地址可能随运行而变化。要验证上面的推断，可以把外面的指针变量本身的地址也传进去，让 Go 用 `==` 比较。为了分清两个作用域，这次把第一个形参改名为 `p`。

```go
package main

import "fmt"

func main() {
	name := "bill"
	namePointer := &name
	check(namePointer, &namePointer)
	fmt.Println(name, *namePointer)
}

func check(p *string, outer **string) {
	fmt.Println(p == *outer)
	fmt.Println(&p == outer)
	*p = "Jim"
	p = nil
	fmt.Println(p == nil)
}
```

*代码 6　前两次比较检查指向和地址，接着分别给 `*p` 和 `p` 赋值。*

```text
true
false
true
Jim Jim
```

`outer` 保存的是图中的 B，沿着 B 找到 `main` 里的 `namePointer`，读出的 `*outer` 就是 A。`p` 也保存着 A，所以第一次比较得到 `true`。第二次比较用 `&p` 取出形参自己的地址 C，和 B 比较，结果就成了 `false`。

执行 `*p = "Jim"` 时，程序沿着 A 找到了 `name`，给它赋了一个新字符串。接着执行 `p = nil`，这次赋值只改了 C 处的形参。回到 `main`，B 处的指针仍然指向 `name`，所以直接读名字和通过指针读名字都能得到 Jim。

这也解释了指针接收者为什么符合 Go 的[值传递规则](https://go.dev/doc/faq#pass_by_value)。调用 `updateName` 时会复制指针值，方法照样可以通过这个副本访问原来的 `alex`。

## 四、给牌局留个副本，为什么手牌跟着变了

现在把上一章的手牌也放进结构体里。假设一局游戏要记下两轮的得分和手里的牌，换牌之前，先执行 `saved := current` 保存当前局面。这样做能不能用来悔牌？把 `main.go` 换成下面的程序试试。

```go
package main

import "fmt"

type game struct {
	scores [2]int
	hand   []string
}

func main() {
	current := game{
		scores: [2]int{7, 9},
		hand:   make([]string, 1, 2),
	}
	current.hand[0] = "A"
	saved := current

	current.scores[0] = 10
	current.hand[0] = "K"
	current.hand = append(current.hand, "2")

	fmt.Println("当前", current.scores, current.hand)
	fmt.Println("保存", saved.scores, saved.hand)
	fmt.Println("扩展后", saved.hand[:2])
}
```

*代码 7　复制同一个结构体，同时观察数组字段和切片字段。*

```text
当前 [10 9] [K 2]
保存 [7 9] [K]
扩展后 [K 2]
```

保存下来的第一轮得分还是 7，手里原来的 A 却变成了 K。更奇怪的是，明明打印 `saved.hand` 时只有一张牌，换成 `saved.hand[:2]` 以后，后来追加的 2 也出现了。

`scores` 的类型是 `[2]int`。数组的两个整数都随结构体一起复制了，所以给 `current.scores[0]` 赋值时，`saved.scores[0]` 仍然保留着 7。

`hand` 的类型是 `[]string`。切片是对底层数组中一段连续元素的描述。复制切片时，指向底层数组的引用、长度和容量都复制了一份。因为两份切片起初指向同一个位置，所以给 `current.hand[0]` 赋值时，`saved.hand[0]` 读到的牌也变了。

![当前牌局和存档各有独立的得分数组，两个手牌切片的长度分别是 2 和 1，都指向存着 K 和 2 的同一数组](/img/posts/go-structs/game.svg)

*图 2　追加后，两个切片都从 K 开始，当前手牌能读到两张，存档只能读到一张。*

### 为什么多出来的牌要重新切片才能看到

`make([]string, 1, 2)` 创建的切片长度为 1，容量为 2。追加第二张牌时原数组还有空位，所以 `append` 在下标 1 写入 `"2"`，返回一个长度为 2 的切片。赋值号左边只有 `current.hand`，于是 `saved.hand` 的长度仍然是 1。

此时直接读 `saved.hand[1]` 会越界，因为下标必须小于长度。但是从切片再切出一段时，上界可以达到它的容量，所以 `saved.hand[:2]` 合法。它产生一个长度为 2 的切片，刚好能看到新写入的那张牌。`saved.hand` 自己的长度依旧没有变化。

如果把代码中的容量也改成 1，再运行一次会怎样？换 K 发生在追加之前，所以 `saved.hand[0]` 仍然会变成 K。等到追加 2 时，容量才不够用，`append` 会为当前手牌分配新数组。这时 `saved.hand` 的容量只有 1，最后那句 `saved.hand[:2]` 也就会越界。

### 怎样才能真的悔牌

要保留换牌之前的 A，可以在 `main.go` 里再导入 `"slices"`，把保存局面的那一行改成下面两行。同时删掉最后一行打印 `saved.hand[:2]` 的语句，因为复制后的切片不保证还有两个位置可用。

```go
saved := current
saved.hand = slices.Clone(current.hand)
```

*代码 8　在换牌之前，给存档单独复制一份手牌。*

```text
当前 [10 9] [K 2]
保存 [7 9] [A]
```

[`slices.Clone`](https://pkg.go.dev/slices#Clone) 会逐个复制切片里的元素。这里的元素都是字符串，换牌时只给当前位置赋一个新字符串，所以这份副本足以保留原来的手牌。要是手里存的是 `[]*Card`，复制出来的元素仍是指向原来那些牌的指针，通过指针修改牌上的字段，两边仍然都能看到。

## 五、哪些数据会跟着副本一起变

有些教材把数组、结构体归在「值类型」里，把切片、map 等归在「引用类型」里。只看这两组名称，很难解释刚才的 `game`。同一次赋值里，得分和手牌的表现就不一样。要判断一次修改会影响谁，可以先看赋值复制了哪些内容，再看下一步写到了哪里。

| 复制的值 | 通过副本能改到什么 |
| --- | --- |
| `int`、`float64`、`bool`、`string` | 给副本重新赋值只改变副本。字符串的字节也不能原地改写 |
| 数组、结构体 | 元素或字段会逐个复制。如果其中有指针或切片，仍可能通过它们改到共享的数据 |
| 指针 | 给 `p` 赋值只改变这个指针变量，给 `*p` 赋值会写入它指向的变量 |
| 切片 | 改元素会写到底层数组。给副本重新切片或接收 `append` 的结果，不会替原变量更新长度 |
| `map` | 通过副本增删或更新键值对，原变量也能查到变化 |
| `channel` | 复制双向通道的值后，可以用一个变量发送数据，用另一个变量从同一通道接收 |
| 函数 | 如果函数用到了外层的局部变量，复制这个闭包后，两份函数值仍共享这些变量 |

*表 2　这里假定指针、map 和通道都不为 `nil`，且下标有效。详见 Go 规范中[值的表示](https://go.dev/ref/spec#Representation_of_values)一节。*

回到开头，`p.firstName = "Jim"` 给值接收者自己的字段赋了新值，所以 `alex` 仍叫 Alex。换成指针接收者以后，赋值写到了 `alex` 的字段里。而 `shuffle` 从一开始交换的就是底层数组里的两张牌，哪怕接收者只拿到一份切片副本，也能把手里的牌洗乱。

[下一章](/2026/12/23/Go-Chapter5-Maps/)把通讯录里的 `map[string]Person` 换成调色板里的 `map[string]Color`。如果用户想收藏一种还没填色值的颜色，程序怎么区分「色值留空」和「根本没有这种颜色」？
