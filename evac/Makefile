CC      = gcc
CFLAGS  = -std=c11 -O2 -Wall -Wextra -pedantic
LDFLAGS = -lm

SRCS    = $(wildcard *.c)
OBJS    = $(SRCS:.c=.o)
TARGET  = evac_engine

all: $(TARGET)

$(TARGET): $(OBJS)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

%.o: %.c
	$(CC) $(CFLAGS) -c $< -o $@

clean:
ifeq ($(OS),Windows_NT)
	del /Q $(OBJS) $(TARGET).exe 2>nul || exit 0
else
	rm -f $(OBJS) $(TARGET)
endif

.PHONY: all clean
