# bring unsafe
#
# Raw memory, the way C does it. Put `bring unsafe` at the top of a file and that file
# can use Mem; no other file can. Addresses are plain ints, so pointer arithmetic is
# ordinary arithmetic:
#
#   p = Mem.alloc(4 * 8)              # room for four 64-bit ints, like malloc
#   for i in range(4):
#       Mem.write64(p + i * 8, i * i)
#   print(Mem.read64(p + 3 * 8))      # 9
#   Mem.free(p)
#
# Nothing here is checked beyond null addresses and negative sizes. Reading or
# writing outside a block, using a block after free, or freeing twice is undefined
# behaviour, exactly as in C: the program may crash or corrupt memory. The reference
# counter does not see this memory, so every alloc needs its own free; Mem.live()
# counts the blocks not yet freed. AddressSanitizer (--sanitize address) does check it.

class Mem:
    # the null address
    static def NULL() -> int:
        return 0

    # uninitialised memory, like malloc
    static def alloc(size: int) -> int:
        Mem.checkSize("alloc", size)
        p = __mem_alloc(size)
        if p == 0 and size > 0:
            throw new Error("Mem.alloc: out of memory (" + str(size) + " bytes)")
        return p

    # zero-filled memory, like calloc
    static def zalloc(size: int) -> int:
        Mem.checkSize("zalloc", size)
        p = __mem_zalloc(size)
        if p == 0 and size > 0:
            throw new Error("Mem.zalloc: out of memory (" + str(size) + " bytes)")
        return p

    # grow or shrink a block, like realloc; the old address must not be used afterwards
    static def realloc(p: int, size: int) -> int:
        Mem.checkSize("realloc", size)
        if size == 0:
            throw new Error("Mem.realloc: size 0; use Mem.free to release a block")
        q = __mem_realloc(p, size)
        if q == 0:
            throw new Error("Mem.realloc: out of memory (" + str(size) + " bytes)")
        return q

    # release a block from alloc, zalloc, realloc or fromStr; free(0) does nothing
    static def free(p: int):
        __mem_free(p)

    # blocks allocated through Mem and not yet freed
    static def live() -> int:
        return __mem_live()

    # unsigned reads
    static def read8(p: int) -> int:
        Mem.checkAddress("read8", p)
        return __mem_load8(p)

    static def read16(p: int) -> int:
        Mem.checkAddress("read16", p)
        return __mem_load16(p)

    static def read32(p: int) -> int:
        Mem.checkAddress("read32", p)
        return __mem_load32(p)

    static def read64(p: int) -> int:
        Mem.checkAddress("read64", p)
        return __mem_load64(p)

    # signed reads (the top bit is the sign, as with int8_t, int16_t, int32_t)
    static def readI8(p: int) -> int:
        return Mem.signExtend(Mem.read8(p), 8)

    static def readI16(p: int) -> int:
        return Mem.signExtend(Mem.read16(p), 16)

    static def readI32(p: int) -> int:
        return Mem.signExtend(Mem.read32(p), 32)

    # writes keep the low bits of the value, as a C cast would
    static def write8(p: int, value: int):
        Mem.checkAddress("write8", p)
        __mem_store8(p, value)

    static def write16(p: int, value: int):
        Mem.checkAddress("write16", p)
        __mem_store16(p, value)

    static def write32(p: int, value: int):
        Mem.checkAddress("write32", p)
        __mem_store32(p, value)

    static def write64(p: int, value: int):
        Mem.checkAddress("write64", p)
        __mem_store64(p, value)

    # double
    static def readFloat(p: int) -> float:
        Mem.checkAddress("readFloat", p)
        return __mem_loadf64(p)

    static def writeFloat(p: int, value: float):
        Mem.checkAddress("writeFloat", p)
        __mem_storef64(p, value)

    # C float (32 bits)
    static def readFloat32(p: int) -> float:
        Mem.checkAddress("readFloat32", p)
        return __mem_loadf32(p)

    static def writeFloat32(p: int, value: float):
        Mem.checkAddress("writeFloat32", p)
        __mem_storef32(p, value)

    # like memmove: the blocks may overlap
    static def copy(dest: int, src: int, size: int):
        Mem.checkSize("copy", size)
        if size > 0:
            Mem.checkAddress("copy", dest)
            Mem.checkAddress("copy", src)
            __mem_copy(dest, src, size)

    # like memset
    static def fill(p: int, byte: int, size: int):
        Mem.checkSize("fill", size)
        if size > 0:
            Mem.checkAddress("fill", p)
            __mem_fill(p, byte, size)

    # like memcmp: negative, 0 or positive
    static def compare(a: int, b: int, size: int) -> int:
        Mem.checkSize("compare", size)
        if size == 0:
            return 0
        Mem.checkAddress("compare", a)
        Mem.checkAddress("compare", b)
        r = __mem_compare(a, b, size)
        if r < 0:
            return -1
        if r > 0:
            return 1
        return 0

    # a NUL-terminated C copy of a string (free it with Mem.free)
    static def fromStr(s: str) -> int:
        if s == null:
            throw new Error("Mem.fromStr: null string")
        return __mem_strdup(s)

    # a Quill string copied from a NUL-terminated C string
    static def toStr(p: int) -> str:
        Mem.checkAddress("toStr", p)
        return __native_cstr(p)

    # the size in bytes of int, float and an address
    static def sizeInt() -> int:
        return 8

    static def sizeFloat() -> int:
        return 8

    static def sizeAddress() -> int:
        return 8

    static def signExtend(value: int, bits: int) -> int:
        top = 1 << (bits - 1)
        if value >= top:
            return value - top * 2
        return value

    private static def checkSize(what: str, size: int):
        if size < 0:
            throw new Error("Mem." + what + ": negative size " + str(size))

    private static def checkAddress(what: str, p: int):
        if p == 0:
            throw new Error("Mem." + what + ": null address")
