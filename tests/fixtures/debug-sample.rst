                                      1 ;--------------------------------------------------------
                                      2 ; File Created by SDCC : free open source ISO C Compiler
                                      3 ; Version 4.5.0 #15242 (MINGW64)
                                      4 ;--------------------------------------------------------
                                      5 	.module debug_sample
                                      6 	
                                      7 	.optsdcc -mmcs51 --model-small
                                      8 ;--------------------------------------------------------
                                      9 ; Public variables in this module
                                     10 ;--------------------------------------------------------
                                     11 	.globl _add_PARM_2
                                     12 	.globl _main
                                     13 	.globl _tick
                                     14 	.globl _work
                                     15 	.globl _rec
                                     16 	.globl _add
                                     17 	.globl _TF2
                                     18 	.globl _EXF2
                                     19 	.globl _RCLK
                                     20 	.globl _TCLK
                                     21 	.globl _EXEN2
                                     22 	.globl _TR2
                                     23 	.globl _C_T2
                                     24 	.globl _CP_RL2
                                     25 	.globl _T2CON_7
                                     26 	.globl _T2CON_6
                                     27 	.globl _T2CON_5
                                     28 	.globl _T2CON_4
                                     29 	.globl _T2CON_3
                                     30 	.globl _T2CON_2
                                     31 	.globl _T2CON_1
                                     32 	.globl _T2CON_0
                                     33 	.globl _PT2
                                     34 	.globl _ET2
                                     35 	.globl _CY
                                     36 	.globl _AC
                                     37 	.globl _F0
                                     38 	.globl _RS1
                                     39 	.globl _RS0
                                     40 	.globl _OV
                                     41 	.globl _F1
                                     42 	.globl _P
                                     43 	.globl _PS
                                     44 	.globl _PT1
                                     45 	.globl _PX1
                                     46 	.globl _PT0
                                     47 	.globl _PX0
                                     48 	.globl _RD
                                     49 	.globl _WR
                                     50 	.globl _T1
                                     51 	.globl _T0
                                     52 	.globl _INT1
                                     53 	.globl _INT0
                                     54 	.globl _TXD
                                     55 	.globl _RXD
                                     56 	.globl _P3_7
                                     57 	.globl _P3_6
                                     58 	.globl _P3_5
                                     59 	.globl _P3_4
                                     60 	.globl _P3_3
                                     61 	.globl _P3_2
                                     62 	.globl _P3_1
                                     63 	.globl _P3_0
                                     64 	.globl _EA
                                     65 	.globl _ES
                                     66 	.globl _ET1
                                     67 	.globl _EX1
                                     68 	.globl _ET0
                                     69 	.globl _EX0
                                     70 	.globl _P2_7
                                     71 	.globl _P2_6
                                     72 	.globl _P2_5
                                     73 	.globl _P2_4
                                     74 	.globl _P2_3
                                     75 	.globl _P2_2
                                     76 	.globl _P2_1
                                     77 	.globl _P2_0
                                     78 	.globl _SM0
                                     79 	.globl _SM1
                                     80 	.globl _SM2
                                     81 	.globl _REN
                                     82 	.globl _TB8
                                     83 	.globl _RB8
                                     84 	.globl _TI
                                     85 	.globl _RI
                                     86 	.globl _P1_7
                                     87 	.globl _P1_6
                                     88 	.globl _P1_5
                                     89 	.globl _P1_4
                                     90 	.globl _P1_3
                                     91 	.globl _P1_2
                                     92 	.globl _P1_1
                                     93 	.globl _P1_0
                                     94 	.globl _TF1
                                     95 	.globl _TR1
                                     96 	.globl _TF0
                                     97 	.globl _TR0
                                     98 	.globl _IE1
                                     99 	.globl _IT1
                                    100 	.globl _IE0
                                    101 	.globl _IT0
                                    102 	.globl _P0_7
                                    103 	.globl _P0_6
                                    104 	.globl _P0_5
                                    105 	.globl _P0_4
                                    106 	.globl _P0_3
                                    107 	.globl _P0_2
                                    108 	.globl _P0_1
                                    109 	.globl _P0_0
                                    110 	.globl _TH2
                                    111 	.globl _TL2
                                    112 	.globl _RCAP2H
                                    113 	.globl _RCAP2L
                                    114 	.globl _T2CON
                                    115 	.globl _B
                                    116 	.globl _ACC
                                    117 	.globl _PSW
                                    118 	.globl _IP
                                    119 	.globl _P3
                                    120 	.globl _IE
                                    121 	.globl _P2
                                    122 	.globl _SBUF
                                    123 	.globl _SCON
                                    124 	.globl _P1
                                    125 	.globl _TH1
                                    126 	.globl _TH0
                                    127 	.globl _TL1
                                    128 	.globl _TL0
                                    129 	.globl _TMOD
                                    130 	.globl _TCON
                                    131 	.globl _PCON
                                    132 	.globl _DPH
                                    133 	.globl _DPL
                                    134 	.globl _SP
                                    135 	.globl _P0
                                    136 	.globl _buf
                                    137 	.globl _flag
                                    138 	.globl _big
                                    139 ;--------------------------------------------------------
                                    140 ; special function registers
                                    141 ;--------------------------------------------------------
                                    142 	.area RSEG    (ABS,DATA)
      000000                        143 	.org 0x0000
                           000080   144 _P0	=	0x0080
                           000081   145 _SP	=	0x0081
                           000082   146 _DPL	=	0x0082
                           000083   147 _DPH	=	0x0083
                           000087   148 _PCON	=	0x0087
                           000088   149 _TCON	=	0x0088
                           000089   150 _TMOD	=	0x0089
                           00008A   151 _TL0	=	0x008a
                           00008B   152 _TL1	=	0x008b
                           00008C   153 _TH0	=	0x008c
                           00008D   154 _TH1	=	0x008d
                           000090   155 _P1	=	0x0090
                           000098   156 _SCON	=	0x0098
                           000099   157 _SBUF	=	0x0099
                           0000A0   158 _P2	=	0x00a0
                           0000A8   159 _IE	=	0x00a8
                           0000B0   160 _P3	=	0x00b0
                           0000B8   161 _IP	=	0x00b8
                           0000D0   162 _PSW	=	0x00d0
                           0000E0   163 _ACC	=	0x00e0
                           0000F0   164 _B	=	0x00f0
                           0000C8   165 _T2CON	=	0x00c8
                           0000CA   166 _RCAP2L	=	0x00ca
                           0000CB   167 _RCAP2H	=	0x00cb
                           0000CC   168 _TL2	=	0x00cc
                           0000CD   169 _TH2	=	0x00cd
                                    170 ;--------------------------------------------------------
                                    171 ; special function bits
                                    172 ;--------------------------------------------------------
                                    173 	.area RSEG    (ABS,DATA)
      000000                        174 	.org 0x0000
                           000080   175 _P0_0	=	0x0080
                           000081   176 _P0_1	=	0x0081
                           000082   177 _P0_2	=	0x0082
                           000083   178 _P0_3	=	0x0083
                           000084   179 _P0_4	=	0x0084
                           000085   180 _P0_5	=	0x0085
                           000086   181 _P0_6	=	0x0086
                           000087   182 _P0_7	=	0x0087
                           000088   183 _IT0	=	0x0088
                           000089   184 _IE0	=	0x0089
                           00008A   185 _IT1	=	0x008a
                           00008B   186 _IE1	=	0x008b
                           00008C   187 _TR0	=	0x008c
                           00008D   188 _TF0	=	0x008d
                           00008E   189 _TR1	=	0x008e
                           00008F   190 _TF1	=	0x008f
                           000090   191 _P1_0	=	0x0090
                           000091   192 _P1_1	=	0x0091
                           000092   193 _P1_2	=	0x0092
                           000093   194 _P1_3	=	0x0093
                           000094   195 _P1_4	=	0x0094
                           000095   196 _P1_5	=	0x0095
                           000096   197 _P1_6	=	0x0096
                           000097   198 _P1_7	=	0x0097
                           000098   199 _RI	=	0x0098
                           000099   200 _TI	=	0x0099
                           00009A   201 _RB8	=	0x009a
                           00009B   202 _TB8	=	0x009b
                           00009C   203 _REN	=	0x009c
                           00009D   204 _SM2	=	0x009d
                           00009E   205 _SM1	=	0x009e
                           00009F   206 _SM0	=	0x009f
                           0000A0   207 _P2_0	=	0x00a0
                           0000A1   208 _P2_1	=	0x00a1
                           0000A2   209 _P2_2	=	0x00a2
                           0000A3   210 _P2_3	=	0x00a3
                           0000A4   211 _P2_4	=	0x00a4
                           0000A5   212 _P2_5	=	0x00a5
                           0000A6   213 _P2_6	=	0x00a6
                           0000A7   214 _P2_7	=	0x00a7
                           0000A8   215 _EX0	=	0x00a8
                           0000A9   216 _ET0	=	0x00a9
                           0000AA   217 _EX1	=	0x00aa
                           0000AB   218 _ET1	=	0x00ab
                           0000AC   219 _ES	=	0x00ac
                           0000AF   220 _EA	=	0x00af
                           0000B0   221 _P3_0	=	0x00b0
                           0000B1   222 _P3_1	=	0x00b1
                           0000B2   223 _P3_2	=	0x00b2
                           0000B3   224 _P3_3	=	0x00b3
                           0000B4   225 _P3_4	=	0x00b4
                           0000B5   226 _P3_5	=	0x00b5
                           0000B6   227 _P3_6	=	0x00b6
                           0000B7   228 _P3_7	=	0x00b7
                           0000B0   229 _RXD	=	0x00b0
                           0000B1   230 _TXD	=	0x00b1
                           0000B2   231 _INT0	=	0x00b2
                           0000B3   232 _INT1	=	0x00b3
                           0000B4   233 _T0	=	0x00b4
                           0000B5   234 _T1	=	0x00b5
                           0000B6   235 _WR	=	0x00b6
                           0000B7   236 _RD	=	0x00b7
                           0000B8   237 _PX0	=	0x00b8
                           0000B9   238 _PT0	=	0x00b9
                           0000BA   239 _PX1	=	0x00ba
                           0000BB   240 _PT1	=	0x00bb
                           0000BC   241 _PS	=	0x00bc
                           0000D0   242 _P	=	0x00d0
                           0000D1   243 _F1	=	0x00d1
                           0000D2   244 _OV	=	0x00d2
                           0000D3   245 _RS0	=	0x00d3
                           0000D4   246 _RS1	=	0x00d4
                           0000D5   247 _F0	=	0x00d5
                           0000D6   248 _AC	=	0x00d6
                           0000D7   249 _CY	=	0x00d7
                           0000AD   250 _ET2	=	0x00ad
                           0000BD   251 _PT2	=	0x00bd
                           0000C8   252 _T2CON_0	=	0x00c8
                           0000C9   253 _T2CON_1	=	0x00c9
                           0000CA   254 _T2CON_2	=	0x00ca
                           0000CB   255 _T2CON_3	=	0x00cb
                           0000CC   256 _T2CON_4	=	0x00cc
                           0000CD   257 _T2CON_5	=	0x00cd
                           0000CE   258 _T2CON_6	=	0x00ce
                           0000CF   259 _T2CON_7	=	0x00cf
                           0000C8   260 _CP_RL2	=	0x00c8
                           0000C9   261 _C_T2	=	0x00c9
                           0000CA   262 _TR2	=	0x00ca
                           0000CB   263 _EXEN2	=	0x00cb
                           0000CC   264 _TCLK	=	0x00cc
                           0000CD   265 _RCLK	=	0x00cd
                           0000CE   266 _EXF2	=	0x00ce
                           0000CF   267 _TF2	=	0x00cf
                                    268 ;--------------------------------------------------------
                                    269 ; overlayable register banks
                                    270 ;--------------------------------------------------------
                                    271 	.area REG_BANK_0	(REL,OVR,DATA)
      000000                        272 	.ds 8
                                    273 ;--------------------------------------------------------
                                    274 ; internal ram data
                                    275 ;--------------------------------------------------------
                                    276 	.area DSEG    (DATA)
      000008                        277 _big::
      000008                        278 	.ds 4
      00000C                        279 _work_calls_10000_6:
      00000C                        280 	.ds 1
      00000D                        281 _work_sum_10000_6:
      00000D                        282 	.ds 2
      00000F                        283 _work_arr_10000_6:
      00000F                        284 	.ds 3
                                    285 ;--------------------------------------------------------
                                    286 ; overlayable items in internal ram
                                    287 ;--------------------------------------------------------
                                    288 	.area	OSEG    (OVR,DATA)
      000012                        289 _add_PARM_2:
      000012                        290 	.ds 2
                                    291 ;--------------------------------------------------------
                                    292 ; Stack segment in internal ram
                                    293 ;--------------------------------------------------------
                                    294 	.area SSEG
      000021                        295 __start__stack:
      000021                        296 	.ds	1
                                    297 
                                    298 ;--------------------------------------------------------
                                    299 ; indirectly addressable internal ram data
                                    300 ;--------------------------------------------------------
                                    301 	.area ISEG    (DATA)
                                    302 ;--------------------------------------------------------
                                    303 ; absolute internal ram data
                                    304 ;--------------------------------------------------------
                                    305 	.area IABS    (ABS,DATA)
                                    306 	.area IABS    (ABS,DATA)
                                    307 ;--------------------------------------------------------
                                    308 ; bit data
                                    309 ;--------------------------------------------------------
                                    310 	.area BSEG    (BIT)
      000000                        311 _flag::
      000000                        312 	.ds 1
                                    313 ;--------------------------------------------------------
                                    314 ; paged external ram data
                                    315 ;--------------------------------------------------------
                                    316 	.area PSEG    (PAG,XDATA)
                                    317 ;--------------------------------------------------------
                                    318 ; uninitialized external ram data
                                    319 ;--------------------------------------------------------
                                    320 	.area XSEG    (XDATA)
      000001                        321 _buf::
      000001                        322 	.ds 16
                                    323 ;--------------------------------------------------------
                                    324 ; absolute external ram data
                                    325 ;--------------------------------------------------------
                                    326 	.area XABS    (ABS,XDATA)
                                    327 ;--------------------------------------------------------
                                    328 ; initialized external ram data
                                    329 ;--------------------------------------------------------
                                    330 	.area XISEG   (XDATA)
                                    331 	.area HOME    (CODE)
                                    332 	.area GSINIT0 (CODE)
                                    333 	.area GSINIT1 (CODE)
                                    334 	.area GSINIT2 (CODE)
                                    335 	.area GSINIT3 (CODE)
                                    336 	.area GSINIT4 (CODE)
                                    337 	.area GSINIT5 (CODE)
                                    338 	.area GSINIT  (CODE)
                                    339 	.area GSFINAL (CODE)
                                    340 	.area CSEG    (CODE)
                                    341 ;--------------------------------------------------------
                                    342 ; interrupt vector
                                    343 ;--------------------------------------------------------
                                    344 	.area HOME    (CODE)
      000000                        345 __interrupt_vect:
      000000 02 00 54         [24]  346 	ljmp	__sdcc_gsinit_startup
      000003 32               [24]  347 	reti
      000004                        348 	.ds	7
      00000B 02 01 63         [24]  349 	ljmp	_tick
                                    350 ; restartable atomic support routines
      00000E                        351 	.ds	2
      000010                        352 sdcc_atomic_exchange_rollback_start::
      000010 00               [12]  353 	nop
      000011 00               [12]  354 	nop
      000012                        355 sdcc_atomic_exchange_pdata_impl:
      000012 E2               [24]  356 	movx	a, @r0
      000013 FB               [12]  357 	mov	r3, a
      000014 EA               [12]  358 	mov	a, r2
      000015 F2               [24]  359 	movx	@r0, a
      000016 80 2C            [24]  360 	sjmp	sdcc_atomic_exchange_exit
      000018 00               [12]  361 	nop
      000019 00               [12]  362 	nop
      00001A                        363 sdcc_atomic_exchange_xdata_impl:
      00001A E0               [24]  364 	movx	a, @dptr
      00001B FB               [12]  365 	mov	r3, a
      00001C EA               [12]  366 	mov	a, r2
      00001D F0               [24]  367 	movx	@dptr, a
      00001E 80 24            [24]  368 	sjmp	sdcc_atomic_exchange_exit
      000020                        369 sdcc_atomic_compare_exchange_idata_impl:
      000020 E6               [12]  370 	mov	a, @r0
      000021 B5 02 02         [24]  371 	cjne	a, ar2, .+#5
      000024 EB               [12]  372 	mov	a, r3
      000025 F6               [12]  373 	mov	@r0, a
      000026 22               [24]  374 	ret
      000027 00               [12]  375 	nop
      000028                        376 sdcc_atomic_compare_exchange_pdata_impl:
      000028 E2               [24]  377 	movx	a, @r0
      000029 B5 02 02         [24]  378 	cjne	a, ar2, .+#5
      00002C EB               [12]  379 	mov	a, r3
      00002D F2               [24]  380 	movx	@r0, a
      00002E 22               [24]  381 	ret
      00002F 00               [12]  382 	nop
      000030                        383 sdcc_atomic_compare_exchange_xdata_impl:
      000030 E0               [24]  384 	movx	a, @dptr
      000031 B5 02 02         [24]  385 	cjne	a, ar2, .+#5
      000034 EB               [12]  386 	mov	a, r3
      000035 F0               [24]  387 	movx	@dptr, a
      000036 22               [24]  388 	ret
      000037                        389 sdcc_atomic_exchange_rollback_end::
                                    390 
      000037                        391 sdcc_atomic_exchange_gptr_impl::
      000037 30 F6 E0         [24]  392 	jnb	b.6, sdcc_atomic_exchange_xdata_impl
      00003A A8 82            [24]  393 	mov	r0, dpl
      00003C 20 F5 D3         [24]  394 	jb	b.5, sdcc_atomic_exchange_pdata_impl
      00003F                        395 sdcc_atomic_exchange_idata_impl:
      00003F EA               [12]  396 	mov	a, r2
      000040 C6               [12]  397 	xch	a, @r0
      000041 F5 82            [12]  398 	mov	dpl, a
      000043 22               [24]  399 	ret
      000044                        400 sdcc_atomic_exchange_exit:
      000044 8B 82            [24]  401 	mov	dpl, r3
      000046 22               [24]  402 	ret
      000047                        403 sdcc_atomic_compare_exchange_gptr_impl::
      000047 30 F6 E6         [24]  404 	jnb	b.6, sdcc_atomic_compare_exchange_xdata_impl
      00004A A8 82            [24]  405 	mov	r0, dpl
      00004C 20 F5 D9         [24]  406 	jb	b.5, sdcc_atomic_compare_exchange_pdata_impl
      00004F 80 CF            [24]  407 	sjmp	sdcc_atomic_compare_exchange_idata_impl
                                    408 ;--------------------------------------------------------
                                    409 ; global & static initialisations
                                    410 ;--------------------------------------------------------
                                    411 	.area HOME    (CODE)
                                    412 	.area GSINIT  (CODE)
                                    413 	.area GSFINAL (CODE)
                                    414 	.area GSINIT  (CODE)
                                    415 	.globl __sdcc_gsinit_startup
                                    416 	.globl __sdcc_program_startup
                                    417 	.globl __start__stack
                                    418 	.globl __mcs51_genXINIT
                                    419 	.globl __mcs51_genXRAMCLEAR
                                    420 	.globl __mcs51_genRAMCLEAR
                                    421 ;	debug-sample.c:4: long big = 100000;
      0000AD 75 08 A0         [24]  422 	mov	_big,#0xa0
      0000B0 75 09 86         [24]  423 	mov	(_big + 1),#0x86
      0000B3 75 0A 01         [24]  424 	mov	(_big + 2),#0x01
      0000B6 75 0B 00         [24]  425 	mov	(_big + 3),#0x00
                                    426 	.area GSFINAL (CODE)
      0000B9 02 00 51         [24]  427 	ljmp	__sdcc_program_startup
                                    428 ;--------------------------------------------------------
                                    429 ; Home
                                    430 ;--------------------------------------------------------
                                    431 	.area HOME    (CODE)
                                    432 	.area HOME    (CODE)
      000051                        433 __sdcc_program_startup:
      000051 02 01 67         [24]  434 	ljmp	_main
                                    435 ;	return from main will return to caller
                                    436 ;--------------------------------------------------------
                                    437 ; code
                                    438 ;--------------------------------------------------------
                                    439 	.area CSEG    (CODE)
                                    440 ;------------------------------------------------------------
                                    441 ;Allocation info for local variables in function 'add'
                                    442 ;------------------------------------------------------------
                                    443 ;b             Allocated with name '_add_PARM_2'
                                    444 ;a             Allocated to registers r6 r7 
                                    445 ;------------------------------------------------------------
                                    446 ;	debug-sample.c:5: unsigned int add(unsigned int a, unsigned int b) { return a + b; }
                                    447 ;	-----------------------------------------
                                    448 ;	 function add
                                    449 ;	-----------------------------------------
      0000BC                        450 _add:
                           000007   451 	ar7 = 0x07
                           000006   452 	ar6 = 0x06
                           000005   453 	ar5 = 0x05
                           000004   454 	ar4 = 0x04
                           000003   455 	ar3 = 0x03
                           000002   456 	ar2 = 0x02
                           000001   457 	ar1 = 0x01
                           000000   458 	ar0 = 0x00
      0000BC AE 82            [24]  459 	mov	r6, dpl
      0000BE AF 83            [24]  460 	mov	r7, dph
      0000C0 E5 12            [12]  461 	mov	a,_add_PARM_2
      0000C2 2E               [12]  462 	add	a, r6
      0000C3 F5 82            [12]  463 	mov	dpl,a
      0000C5 E5 13            [12]  464 	mov	a,(_add_PARM_2 + 1)
      0000C7 3F               [12]  465 	addc	a, r7
      0000C8 F5 83            [12]  466 	mov	dph,a
      0000CA 22               [24]  467 	ret
                                    468 ;------------------------------------------------------------
                                    469 ;Allocation info for local variables in function 'rec'
                                    470 ;------------------------------------------------------------
                                    471 ;n             Allocated to registers r6 r7 
                                    472 ;k             Allocated to registers 
                                    473 ;------------------------------------------------------------
                                    474 ;	debug-sample.c:6: int rec(int n) __reentrant { int k = n; if (n == 0) return 0; return k + rec(n - 1); }
                                    475 ;	-----------------------------------------
                                    476 ;	 function rec
                                    477 ;	-----------------------------------------
      0000CB                        478 _rec:
      0000CB AE 82            [24]  479 	mov	r6, dpl
      0000CD AF 83            [24]  480 	mov	r7, dph
      0000CF EE               [12]  481 	mov	a,r6
      0000D0 4F               [12]  482 	orl	a,r7
      0000D1 70 04            [24]  483 	jnz	00102$
      0000D3 90 00 00         [24]  484 	mov	dptr,#0x0000
      0000D6 22               [24]  485 	ret
      0000D7                        486 00102$:
      0000D7 EE               [12]  487 	mov	a,r6
      0000D8 24 FF            [12]  488 	add	a,#0xff
      0000DA F5 82            [12]  489 	mov	dpl,a
      0000DC EF               [12]  490 	mov	a,r7
      0000DD 34 FF            [12]  491 	addc	a,#0xff
      0000DF F5 83            [12]  492 	mov	dph,a
      0000E1 C0 07            [24]  493 	push	ar7
      0000E3 C0 06            [24]  494 	push	ar6
      0000E5 12 00 CB         [24]  495 	lcall	_rec
      0000E8 AC 82            [24]  496 	mov	r4, dpl
      0000EA AD 83            [24]  497 	mov	r5, dph
      0000EC D0 06            [24]  498 	pop	ar6
      0000EE D0 07            [24]  499 	pop	ar7
      0000F0 EC               [12]  500 	mov	a,r4
      0000F1 2E               [12]  501 	add	a, r6
      0000F2 F5 82            [12]  502 	mov	dpl,a
      0000F4 ED               [12]  503 	mov	a,r5
      0000F5 3F               [12]  504 	addc	a, r7
      0000F6 F5 83            [12]  505 	mov	dph,a
      0000F8 22               [24]  506 	ret
                                    507 ;------------------------------------------------------------
                                    508 ;Allocation info for local variables in function 'work'
                                    509 ;------------------------------------------------------------
                                    510 ;calls         Allocated with name '_work_calls_10000_6'
                                    511 ;sum           Allocated with name '_work_sum_10000_6'
                                    512 ;arr           Allocated with name '_work_arr_10000_6'
                                    513 ;p             Allocated to registers 
                                    514 ;j             Allocated to registers r2 
                                    515 ;------------------------------------------------------------
                                    516 ;	debug-sample.c:7: void work(void) {
                                    517 ;	-----------------------------------------
                                    518 ;	 function work
                                    519 ;	-----------------------------------------
      0000F9                        520 _work:
                                    521 ;	debug-sample.c:9: unsigned int sum = 0;
      0000F9 E4               [12]  522 	clr	a
      0000FA F5 0D            [12]  523 	mov	_work_sum_10000_6,a
      0000FC F5 0E            [12]  524 	mov	(_work_sum_10000_6 + 1),a
                                    525 ;	debug-sample.c:11: unsigned char *p = arr;
      0000FE 7B 0F            [12]  526 	mov	r3,#_work_arr_10000_6
      000100 FC               [12]  527 	mov	r4,a
      000101 7D 40            [12]  528 	mov	r5,#0x40
                                    529 ;	debug-sample.c:13: for (j = 0; j < 3; j++) { arr[j] = j; sum = add(sum, *p++); }
      000103 FA               [12]  530 	mov	r2,a
      000104                        531 00102$:
      000104 EA               [12]  532 	mov	a,r2
      000105 24 0F            [12]  533 	add	a, #_work_arr_10000_6
      000107 F8               [12]  534 	mov	r0,a
      000108 A6 02            [24]  535 	mov	@r0,ar2
      00010A 8B 82            [24]  536 	mov	dpl,r3
      00010C 8C 83            [24]  537 	mov	dph,r4
      00010E 8D F0            [24]  538 	mov	b,r5
      000110 12 01 79         [24]  539 	lcall	__gptrget
      000113 FF               [12]  540 	mov	r7,a
      000114 A3               [24]  541 	inc	dptr
      000115 AB 82            [24]  542 	mov	r3,dpl
      000117 AC 83            [24]  543 	mov	r4,dph
      000119 8F 12            [24]  544 	mov	_add_PARM_2,r7
      00011B 75 13 00         [24]  545 	mov	(_add_PARM_2 + 1),#0x00
      00011E 85 0D 82         [24]  546 	mov	dpl, _work_sum_10000_6
      000121 85 0E 83         [24]  547 	mov	dph, (_work_sum_10000_6 + 1)
      000124 C0 05            [24]  548 	push	ar5
      000126 C0 04            [24]  549 	push	ar4
      000128 C0 03            [24]  550 	push	ar3
      00012A C0 02            [24]  551 	push	ar2
      00012C 12 00 BC         [24]  552 	lcall	_add
      00012F 85 82 0D         [24]  553 	mov	_work_sum_10000_6,dpl
      000132 85 83 0E         [24]  554 	mov	(_work_sum_10000_6 + 1),dph
      000135 D0 02            [24]  555 	pop	ar2
      000137 D0 03            [24]  556 	pop	ar3
      000139 D0 04            [24]  557 	pop	ar4
      00013B D0 05            [24]  558 	pop	ar5
      00013D 0A               [12]  559 	inc	r2
      00013E BA 03 00         [24]  560 	cjne	r2,#0x03,00119$
      000141                        561 00119$:
      000141 40 C1            [24]  562 	jc	00102$
                                    563 ;	debug-sample.c:14: calls++;
      000143 05 0C            [12]  564 	inc	_work_calls_10000_6
                                    565 ;	debug-sample.c:15: big += sum;
      000145 AC 0D            [24]  566 	mov	r4,_work_sum_10000_6
      000147 AD 0E            [24]  567 	mov	r5,(_work_sum_10000_6 + 1)
      000149 E4               [12]  568 	clr	a
      00014A FE               [12]  569 	mov	r6,a
      00014B FF               [12]  570 	mov	r7,a
      00014C EC               [12]  571 	mov	a,r4
      00014D 25 08            [12]  572 	add	a, _big
      00014F F5 08            [12]  573 	mov	_big,a
      000151 ED               [12]  574 	mov	a,r5
      000152 35 09            [12]  575 	addc	a, (_big + 1)
      000154 F5 09            [12]  576 	mov	(_big + 1),a
      000156 EE               [12]  577 	mov	a,r6
      000157 35 0A            [12]  578 	addc	a, (_big + 2)
      000159 F5 0A            [12]  579 	mov	(_big + 2),a
      00015B EF               [12]  580 	mov	a,r7
      00015C 35 0B            [12]  581 	addc	a, (_big + 3)
      00015E F5 0B            [12]  582 	mov	(_big + 3),a
                                    583 ;	debug-sample.c:16: flag = !flag;
      000160 B2 00            [12]  584 	cpl	_flag
                                    585 ;	debug-sample.c:17: }
      000162 22               [24]  586 	ret
                                    587 ;------------------------------------------------------------
                                    588 ;Allocation info for local variables in function 'tick'
                                    589 ;------------------------------------------------------------
                                    590 ;	debug-sample.c:18: void tick(void) __interrupt(1) { P1 = TL0; }
                                    591 ;	-----------------------------------------
                                    592 ;	 function tick
                                    593 ;	-----------------------------------------
      000163                        594 _tick:
      000163 85 8A 90         [24]  595 	mov	_P1,_TL0
      000166 32               [24]  596 	reti
                                    597 ;	eliminated unneeded mov psw,# (no regs used in bank)
                                    598 ;	eliminated unneeded push/pop not_psw
                                    599 ;	eliminated unneeded push/pop dpl
                                    600 ;	eliminated unneeded push/pop dph
                                    601 ;	eliminated unneeded push/pop b
                                    602 ;	eliminated unneeded push/pop acc
                                    603 ;------------------------------------------------------------
                                    604 ;Allocation info for local variables in function 'main'
                                    605 ;------------------------------------------------------------
                                    606 ;	debug-sample.c:19: void main(void) { while (1) { work(); buf[0] = rec(3); } }
                                    607 ;	-----------------------------------------
                                    608 ;	 function main
                                    609 ;	-----------------------------------------
      000167                        610 _main:
      000167                        611 00102$:
      000167 12 00 F9         [24]  612 	lcall	_work
      00016A 90 00 03         [24]  613 	mov	dptr,#0x0003
      00016D 12 00 CB         [24]  614 	lcall	_rec
      000170 AE 82            [24]  615 	mov	r6, dpl
      000172 90 00 01         [24]  616 	mov	dptr,#_buf
      000175 EE               [12]  617 	mov	a,r6
      000176 F0               [24]  618 	movx	@dptr,a
      000177 80 EE            [24]  619 	sjmp	00102$
                                    620 	.area CSEG    (CODE)
                                    621 	.area CONST   (CODE)
                                    622 	.area XINIT   (CODE)
                                    623 	.area CABS    (ABS,CODE)
