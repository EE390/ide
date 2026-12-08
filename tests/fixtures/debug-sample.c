#include <8052.h>
__xdata unsigned char buf[16];
__bit flag;
long big = 100000;
unsigned int add(unsigned int a, unsigned int b) { return a + b; }
int rec(int n) __reentrant { int k = n; if (n == 0) return 0; return k + rec(n - 1); }
void work(void) {
    static unsigned char calls;
    unsigned int sum = 0;
    unsigned char arr[3];
    unsigned char *p = arr;
    unsigned char j;
    for (j = 0; j < 3; j++) { arr[j] = j; sum = add(sum, *p++); }
    calls++;
    big += sum;
    flag = !flag;
}
void tick(void) __interrupt(1) { P1 = TL0; }
void main(void) { while (1) { work(); buf[0] = rec(3); } }
