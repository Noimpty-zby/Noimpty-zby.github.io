---
title: "Go 第五章：用 map 做颜色表，怎样判断一个键还在不在？"
date: 2026-12-23 22:46:00
description: "把 red 的色值改成空字符串，再把 red 从颜色表里删掉。两次查询都得到空字符串，程序怎么区分这两种情况？从 make、delete 和 range 写起，最后用 map 和结构体做一个可以收藏颜色的调色板。"
categories:
  - [课外, AI Infra, Go]
tags:
  - map
  - 键值对
  - 零值
  - 值传递
  - 结构体
series: Go
privacy: protected
sitemap: false
private_section: 课外
---

调色板上有两个按钮。点「清空色值」，保留颜色名 `red`，等下次再填色值。点「删除颜色」，连 `red` 这一行也一起删掉。

两次操作之后，用 `colors["red"]` 查到的都是空字符串。如果程序只看这个结果，重新打开调色板时，究竟该不该给 `red` 留一行？

<!-- more -->

## 一、用颜色名查色值

[上一章](/2026/12/22/Go-Chapter4-Structs/)用 `alex.firstName` 取出联系人的名字。写这行代码时，字段名 `firstName` 已经确定了。调色板里的颜色名却可以由用户临时输入，今天叫 `red`，明天还可以加一个叫 `sunset` 的颜色。

在 Go 里，可以用 **map** 按颜色名保存和查找色值。沿用第一章的 `code` 目录，在 `go.mod` 旁边新建 `MAP` 目录，把下面的程序保存为 `MAP/main.go`。进入 `MAP` 目录运行 `go run .`。本章使用 Go 1.27.3。

```go
package main

import "fmt"

func main() {
	colors := map[string]string{
		"red":   "#ff0000",
		"green": "#00ff00",
	}

	name := "red"
	fmt.Println(colors[name])
	fmt.Println(colors)
}
```

*代码 1　把 name 换成 "green"，就可以用同一行查询语句取出绿色的色值。*

```text
#ff0000
map[green:#00ff00 red:#ff0000]
```

在这张表里，查找时用的颜色名 `"red"` 叫作**键**（key），查到的色值 `"#ff0000"` 叫作**值**（value）。读 `map[string]string` 时，方括号里的 `string` 是键的类型，后面的 `string` 是值的类型。

`map[string]string{...}` 是一个 map 字面量。花括号里的 `"red": "#ff0000"` 就是一个键值对，冒号左边是键，右边是值。查找时，`colors[name]` 用的是变量 `name` 里存的 `"red"`。如果写成 `colors["name"]`，查的就是字面上的四个字母 `name`。

map 的类型一般写成 `map[K]V`，其中 `K` 表示键类型，`V` 表示值类型。Go 会在编译时检查这两种类型。比如在代码 1 里写 `colors[1]`，键的类型就不对。写 `colors["red"] = 1`，则是值的类型不对。

键和值也可以用不同的类型。比如要统计每种颜色被选中过多少次，就可以用 `map[string]int`，这样取到的次数能直接参与加法。

### 什么类型能当键

查找时需要判断两个键是否相等，所以 Go 要求[键的类型可比较](https://go.dev/ref/spec#Map_types)。字符串可以比较，`"red"` 和 `"Red"` 是两个不同的键。每个键在表里只出现一次，但不同的键可以对应同一个值。比如 `"red"` 和 `"红色"` 都可以对应 `"#ff0000"`。

如果想反过来用红、绿、蓝三个分量查颜色名，可以写 `map[[3]byte]string`。这里有两层方括号。最外面的方括号属于 map，里面的 `[3]byte` 是键的类型。两个这样的数组可以逐项比较。换成切片 `[]byte` 就不行了，因为两个切片不能用 `==` 判断内容是否相等。

## 二、用 make 建表，用 delete 删掉一项

如果一开始就知道有哪些颜色，像代码 1 那样把初值写进字面量最方便。如果颜色是用户逐个加进来的，可以先创建一张空表。保留 `package main` 和 `import "fmt"`，把 `main` 函数里的内容换成下面几行。

```go
colors := make(map[string]string)
colors["red"] = "#ff0000"
colors["green"] = "#00ff00"
fmt.Println(colors)

delete(colors, "red")
fmt.Println(colors)
```

*代码 2　先加两种颜色，再按名字删除其中一种。*

```text
map[green:#00ff00 red:#ff0000]
map[green:#00ff00]
```

`make` 是 Go 的内置函数。这里传给它的是一个类型 `map[string]string`，返回的是一张已经可以写入的空表。用空字面量 `colors := map[string]string{}` 也能得到这样的表。

`colors["red"]` 放在赋值号左边时，如果这张可写的表里还没有这个键，Go 就增加一项。如果已经有了，就替换原来的色值。比如先写入简写的 `"#f00"`，随后又给同一个键写入 `"#ff0000"`，表里仍然只有一项 `"red"`。

`len(colors)` 返回当前有多少个键值对。要是预计会存两种颜色，可以写成 `make(map[string]string, 2)`。这里的 `2` 只给出[预计的元素数量](https://go.dev/ref/spec#Making_slices_maps_and_channels)，刚建好时长度仍是 0，以后也能再加第三种颜色。和切片不同，Go 不允许用 `cap(colors)` 查询 map 的容量。

`delete` 也是内置函数。`delete(colors, "red")` 直接从原表移除键 `"red"` 和它对应的值，没有返回值。如果要保留删掉的色值，需要先把它读出来。对同一个键再删一次也不会报错，因为找不到这个键时，`delete` 什么也不做。

## 三、用 ok 判断键是否存在

现在让两个按钮依次操作同一种颜色。把 `main` 的函数体换成下面的代码。格式串里的 `%q` 会给字符串加上引号，这样就能看清空字符串。后面的 `%t` 打印布尔值，`%d` 把整数按十进制打印出来。

```go
colors := map[string]string{
	"red":   "#ff0000",
	"green": "#00ff00",
}

colors["red"] = ""
hex, ok := colors["red"]
fmt.Printf("%q %t %d\n", hex, ok, len(colors))

delete(colors, "red")
hex, ok = colors["red"]
fmt.Printf("%q %t %d\n", hex, ok, len(colors))
```

*代码 3　每行依次打印查到的色值、键是否存在，以及查询之后表里还剩几项。*

```text
"" true 2
"" false 1
```

第一次读到的是刚才存进去的 `""`，所以 `ok` 为 `true`。第二次查询时，`"red"` 已经不存在了。Go 规定，读取一个缺失的键会得到**值类型的零值**。这里的值类型是 `string`，它的零值恰好也是 `""`。读取本身不会把这一项加回去，所以最后的长度还是 1。

![清空色值后，red 这一行仍在，查询结果是空字符串和 true。删除颜色后只剩 green，查询 red 得到空字符串和 false。](/img/posts/go-maps/lookup.svg)

*图 1　两次查询的第一个结果相同。右边的表里已经没有 red 这一行，空字符串是查询时得到的零值。*

如果只写 `hex := colors["red"]`，就只拿到色值。写成 `hex, ok := colors["red"]` 时，[map 索引表达式](https://go.dev/ref/spec#Index_expressions)还会给出一个布尔值。这种写法常叫作 *comma ok*。`ok` 是惯用的变量名，也可以取名 `exists`。第二次查询时，这两个变量都已在同一作用域声明过，所以用 `=` 重新赋值。

如果只关心这一行还在不在，可以写 `if _, ok := colors["red"]; ok { ... }`。分号前先查一次表，用下划线 `_` 丢掉色值。分号后的 `ok` 是判断条件，只有键存在时才执行花括号里的代码。

有时恰好可以利用零值。比如 `counts := make(map[string]int)` 之后直接执行 `counts["red"]++`，第一次读取缺失的计数会得到 0，递增后写回 1。下一次再执行就会变成 2。

### 声明过的 map 为什么还可能写不进去

把代码 2 的第一行换成 `var colors map[string]string`，程序照样能编译，却会在第一次写入时停下来。上一章的 `var alex Person` 声明完就能给字段赋值，为什么这里还需要多做一步？

```go
var colors map[string]string
hex, ok := colors["red"]
fmt.Printf("%t %d %q %t\n", colors == nil, len(colors), hex, ok)
delete(colors, "red")

colors = make(map[string]string)
fmt.Println(colors == nil, len(colors))
colors["red"] = "#ff0000"
fmt.Println(colors["red"])
```

*代码 4　替换 main 的函数体，对照初始化前后的 nil 判断和长度。*

```text
true 0 "" false
false 0
#ff0000
```

`Person` 的零值已经包含每个字段，因而可以直接给 `alex.firstName` 赋值。颜色表的例子里则要分清两个零值。`var colors map[string]string` 让变量 `colors` 取 **map 类型的零值** `nil`。通过它查不到任何键，读出来的 `hex` 才取 **string 类型的零值** `""`。

`nil` map 和刚用 `make` 建好的空表长度都是 0。两者都能读、能调用 `delete`，遍历时循环体也都执行零次。区别在于前者还不能写入。删掉代码 4 中的 `colors = make(map[string]string)`，执行到 `colors["red"] = "#ff0000"` 时就会触发 `panic: assignment to entry in nil map`。

## 四、用 range 逐行打印颜色表

代码 2 里先写入了 `"red"`，打印整张表时却是 `"green"` 排在前面。如果改成每行只打印一种颜色，第一行也一定是绿色吗？

把 `main.go` 换成下面的完整程序。这次在删除前后各调用一次 `printMap`，这样就能看出循环执行了几次。

```go
package main

import "fmt"

func main() {
	colors := make(map[string]string)
	colors["red"] = "#ff0000"
	colors["green"] = "#00ff00"

	fmt.Println(colors)
	printMap(colors)

	delete(colors, "red")
	fmt.Println(colors)
	printMap(colors)
}

func printMap(m map[string]string) {
	for key, value := range m {
		fmt.Println(key, value)
	}
}
```

*代码 5　把颜色表作为实参传给 printMap。下面是一次运行的结果。*

```text
map[green:#00ff00 red:#ff0000]
red #ff0000
green #00ff00
map[green:#00ff00]
green #00ff00
```

遍历切片时，`range` 给出的是下标和元素。换成 map，第一个变量 `key` 拿到的是键，第二个变量 `value` 拿到的是这个键对应的值。这里两者都是字符串，所以循环里拿到的一对就是颜色名和色值。

如果只想列出颜色名，写 `for name := range m` 就够了。只想看色值时，则要写 `for _, hex := range m`。变量名由程序员自己取，即使把第一个变量命名为 `value`，它拿到的也仍然是键。

`fmt.Println(colors)` 把整个 map 交给了 [fmt 包](https://pkg.go.dev/fmt#example-package-Formats)格式化。打印这里的字符串键时，`fmt` 会按键排序，所以 `green` 在 `red` 前面。`printMap` 却是每次循环拿到一对字符串就打印一行，`fmt` 根本看不到整张表。

Go [没有规定 map 的遍历顺序](https://go.dev/ref/spec#For_range)。因此，上面第二、三行也可能交换位置。即使连续几次都先打印红色，也不能据此推断下一次的顺序。删除红色后只剩一项，两种写法自然都只会列出绿色。

### 如果要求每次都按颜色名排序

[第三章](/2026/12/21/Go-Chapter3-Deck/)用 `slices.Sort` 给手牌排序。这里可以先把键收集到一个切片里，排好序后再逐个查色值。在代码 5 的 `import "fmt"` 下面加一行 `import "slices"`，然后用这个版本替换原来的 `printMap`。

```go
func printMap(m map[string]string) {
	keys := make([]string, 0, len(m))
	for name := range m {
		keys = append(keys, name)
	}

	slices.Sort(keys)
	for _, name := range keys {
		fmt.Println(name, m[name])
	}
}
```

*代码 6　第一次遍历 map 收集键，第二次遍历排好序的切片。*

```text
map[green:#00ff00 red:#ff0000]
green #00ff00
red #ff0000
map[green:#00ff00]
green #00ff00
```

这里的 `make` 创建的是切片。第二个参数 `0` 表示初始长度，第三个参数 `len(m)` 表示初始容量。表里有两种颜色，就预留两个位置，等 `append` 把名字逐个添进去。如果写成 `make([]string, len(m))`，切片开头就已经有两个空字符串，继续追加以后长度会变成 4。

两个循环里 `name` 所在的位置也换了。第一次它是 map 的键，第二次它是切片的元素，所以要用 `_` 跳过切片下标。[slices.Sort](https://pkg.go.dev/slices#Sort) 改变的是 `keys` 里名字的排列，后面的循环才有了确定的输出顺序。

## 五、把 map 传给函数，能改到外面的表吗

上一章给联系人改名时，值接收者只改到了自己的副本。这次把 `delete` 也移进函数，再让函数建一张新表。运行前可以先猜一猜，回到 `main` 以后，原表里的红色还在吗？新加的蓝色又在哪张表里？

```go
package main

import "fmt"

func edit(m map[string]string) map[string]string {
	delete(m, "red")

	m = make(map[string]string)
	m["blue"] = "#0000ff"
	return m
}

func main() {
	colors := map[string]string{
		"red":   "#ff0000",
		"green": "#00ff00",
	}

	other := edit(colors)
	fmt.Println(colors)
	fmt.Println(other)
}
```

*代码 7　用这段完整程序替换 main.go，分别打印传进去的表和返回的表。*

```text
map[green:#00ff00]
map[blue:#0000ff]
```

调用 `edit(colors)` 时仍然按值传参。根据 Go 规范对[值的表示](https://go.dev/ref/spec#Representation_of_values)的说明，map 值包含对底层数据结构的引用。形参 `m` 得到这份引用的副本，所以刚进入函数时，`m` 和 `colors` 访问的是同一张表。

执行 `delete(m, "red")` 时，删掉的是这张表里的红色。因此回到 `main` 再查 `colors`，就只剩绿色了。

![删除 red 后，colors 和 m 共同引用只剩 green 的表。给 m 重新赋值并添加 blue 后，colors 仍引用原表，m 引用另一张只含 blue 的表。](/img/posts/go-maps/reassign.svg)

*图 2　上下两幅图分别取自 delete 执行之后和 return 执行之前。*

接下来的 `m = make(map[string]string)` 创建了另一张空表。赋值号左边只有局部变量 `m`，所以 `colors` 仍然引用原来的表。随后 `m["blue"] = "#0000ff"` 写进了新表。函数用 `return m` 把新表传回去，`main` 里的 `other` 才能查到蓝色。

即使传进去的是 `nil`，函数内重新给 `m` 赋值也不会替调用者初始化变量。如果希望调用结束后 `colors` 用上新表，可以把代码 7 中 `main` 的最后三行换成 `colors = edit(colors)` 和 `fmt.Println(colors)`。这次打印出来的就只有蓝色了。

## 六、什么时候用 map，什么时候用 struct

假设调色板又多了一个功能，用户可以收藏喜欢的颜色。每种颜色既要保存十六进制色值，又要记住有没有被收藏。最初的 `map[string]string` 只能给每个名字配一个字符串，收藏状态放在哪里合适？

先看一条记录。每种颜色都有色值和收藏状态，程序编写时就能确定这两个字段。用 `struct` 可以分别规定 `Hex` 是字符串、`Favorite` 是布尔值。这样就能直接写 `if c.Favorite`，也不必约定用哪个字符串代表已收藏。

再看整张表。用户给颜色起的名字不固定，运行时才知道要查的是 `"red"` 还是 `"sunset"`。保留原来的字符串键，把对应的值从 `string` 换成 `Color`，就得到了 `map[string]Color`。

这里有个很实用的区别。把 `c.Favorite` 拼成 `c.Favorit`，编译器会指出 `Color` 没有这个字段。把 `palette["red"]` 拼成 `palette["rde"]` 却能通过编译，因为 `"rde"` 也是合法的字符串。这个名字是否真的登记过，要等程序查表时才知道。

下面的程序只允许收藏已经登记过的颜色。先收藏尚未填写色值的红色，再尝试收藏表里没有的蓝色。

```go
package main

import "fmt"

type Color struct {
	Hex      string
	Favorite bool
}

func markFavorite(palette map[string]Color, name string) bool {
	c, ok := palette[name]
	if !ok {
		return false
	}

	c.Favorite = true
	palette[name] = c
	return true
}

func main() {
	palette := map[string]Color{
		"red":   {},
		"green": {Hex: "#00ff00"},
	}

	fmt.Println(markFavorite(palette, "red"))
	fmt.Println(markFavorite(palette, "blue"))
	fmt.Printf("%q %t\n", palette["red"].Hex, palette["red"].Favorite)
	fmt.Println(len(palette))
}
```

*代码 8　用这段完整程序替换 main.go。markFavorite 返回 true 表示找到了这个名字并已把它标为收藏。*

```text
true
false
"" true
2
```

`"red": {}` 中的 `{}` 是 `Color{}` 的简写，元素类型可以从外层的 `map[string]Color` 推断出来。它的 `Hex` 为 `""`，`Favorite` 为 `false`。在第一次收藏之前，单独读 `palette["red"]` 和 `palette["blue"]`，得到的恰好都是这个结构体零值。

`!ok` 表示没有找到这个键。这时函数会提前返回 `false`，后面的赋值都不会执行。

试着把取值语句和紧跟着的整个 `if !ok` 代码块一起换成一行 `c := palette[name]`。查不到蓝色时，函数照样会把拿到的零值改成已收藏，再写回 `palette["blue"]`。这样，点一次收藏就会凭空多出一种颜色，最后的长度也会从 2 变成 3。

### 为什么要把 c 写回去

读取 `palette["red"].Hex` 没有问题，但不能直接写 `palette["red"].Favorite = true`。Go 允许把 [map 索引表达式放在赋值号左边](https://go.dev/ref/spec#Assignment_statements)，所以能替换整个 `palette["red"]`。这个元素本身却不可寻址，不能直接给它的某个字段赋值。

`c, ok := palette[name]` 把查到的结构体复制给了局部变量 `c`。接下来 `c.Favorite = true` 改的是这个副本，直到执行 `palette[name] = c`，表里才会保存新的收藏状态。把代码 8 恢复原样，这次只删掉写回的那一行，再运行一次。虽然函数依然返回 `true`，第三行却会变成 `"" false`。

回到开头的两个按钮。点「清空色值」时，先取出已有的 `Color`，只把 `c.Hex` 改为 `""` 再写回，颜色名和收藏状态都能保留。点「删除颜色」时，执行 `delete(palette, name)` 就会移除整条记录。下次打开调色板，是否还要显示这一行，取决于 `ok`，和色值里有没有字符无关。
